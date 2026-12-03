-- ============================================================================
-- Migration: 202612030002_match_commit_checkpoint.sql
-- Description: Wave 8.1 — Batched WAL checkpoint commit RPC for MatchRoom DO.
--              Atomically advances match_states from p_expected_seq to
--              p_target_seq, inserts ordered match_room_events, and preserves
--              provably-fair match_rolls receipts for batched roll events.
-- ============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.match_commit_checkpoint(
    p_match_id uuid,
    p_expected_seq integer,
    p_target_seq integer,
    p_new_state jsonb,
    p_events jsonb DEFAULT '[]'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_cur_seq integer;
    v_cur_state jsonb;
    v_room_code text;
    v_host text;
    v_ev jsonb;
    v_ev_seq integer;
    v_ev_type text;
    v_ev_payload jsonb;
    v_roll_val integer;
    v_seat_color text;
    v_roll_wallet text;
BEGIN
    SELECT seq, state, host_address INTO v_cur_seq, v_cur_state, v_host
    FROM public.match_states
    WHERE match_id = p_match_id::text
    FOR UPDATE;

    IF NOT FOUND THEN
        IF p_expected_seq <= 0 THEN
            SELECT m.room_code,
                   COALESCE(
                       (SELECT s.wallet_address FROM public.match_seats s
                        WHERE s.match_id = p_match_id AND s.seat_index = 0),
                       m.participants[1]
                   )
            INTO v_room_code, v_host
            FROM public.matches m
            WHERE m.id = p_match_id;

            IF v_room_code IS NULL OR v_host IS NULL THEN
                RETURN jsonb_build_object('ok', false, 'error', 'MATCH_NOT_FOUND');
            END IF;

            INSERT INTO public.match_states (
                match_id, room_code, host_address, seq, state,
                color_corner, player_seats, updated_at
            )
            VALUES (
                p_match_id::text,
                v_room_code,
                v_host,
                GREATEST(0, p_target_seq),
                p_new_state,
                COALESCE(p_new_state->'initialBoardConfig'->'colorCorner', '{}'::jsonb),
                COALESCE(p_new_state->'initialBoardConfig'->'players', '[]'::jsonb),
                now()
            )
            ON CONFLICT (match_id) DO UPDATE
            SET state = EXCLUDED.state,
                seq = GREATEST(public.match_states.seq, EXCLUDED.seq),
                updated_at = now();
        ELSE
            RETURN jsonb_build_object('ok', false, 'error', 'MATCH_NOT_FOUND');
        END IF;
    ELSE
        -- Idempotent skip if this checkpoint or a newer one is already durable
        IF p_target_seq <= v_cur_seq THEN
            RETURN jsonb_build_object(
                'ok', true,
                'seq', v_cur_seq,
                'already_committed', true
            );
        END IF;

        IF v_cur_seq <> p_expected_seq THEN
            RETURN jsonb_build_object(
                'ok', false,
                'error', 'STALE_SEQ',
                'current_seq', v_cur_seq,
                'state', v_cur_state
            );
        END IF;

        UPDATE public.match_states
        SET
            state = p_new_state,
            seq = p_target_seq,
            updated_at = now()
        WHERE match_id = p_match_id::text;
    END IF;

    -- Insert all batched WAL events in ascending seq order
    IF p_events IS NOT NULL AND jsonb_typeof(p_events) = 'array' THEN
        FOR v_ev IN
            SELECT elem
            FROM jsonb_array_elements(p_events) AS elem
            ORDER BY COALESCE((elem->>'seq')::integer, p_target_seq) ASC
        LOOP
            v_ev_seq := COALESCE((v_ev->>'seq')::integer, p_target_seq);
            v_ev_type := COALESCE(NULLIF(v_ev->>'event_type', ''), 'move_committed');
            v_ev_payload := COALESCE(v_ev->'payload', '{}'::jsonb);

            INSERT INTO public.match_room_events (match_id, event_type, seq, payload)
            VALUES (p_match_id, v_ev_type, v_ev_seq, v_ev_payload);

            IF v_ev_payload ? 'rollValue' THEN
                BEGIN
                    v_roll_val := (v_ev_payload->>'rollValue')::integer;
                EXCEPTION WHEN OTHERS THEN
                    v_roll_val := NULL;
                END;
                v_seat_color := v_ev_payload->>'seatColor';

                IF v_roll_val IS NOT NULL
                   AND v_roll_val BETWEEN 1 AND 6
                   AND v_seat_color IN ('green', 'red', 'yellow', 'blue') THEN
                    v_roll_wallet := lower(NULLIF(trim(COALESCE(v_ev_payload->>'walletAddress', '')), ''));
                    IF v_roll_wallet IS NULL OR NOT EXISTS (
                        SELECT 1 FROM public.players WHERE wallet_address = v_roll_wallet
                    ) THEN
                        v_roll_wallet := v_host;
                    END IF;

                    IF v_roll_wallet IS NOT NULL THEN
                        INSERT INTO public.match_rolls (
                            match_id,
                            wallet_address,
                            seat_color,
                            turn_seq,
                            result,
                            status,
                            consumed_seq
                        )
                        VALUES (
                            p_match_id::text,
                            v_roll_wallet,
                            v_seat_color,
                            v_ev_seq,
                            v_roll_val,
                            CASE WHEN v_ev_type = 'roll_minted' THEN 'available' ELSE 'consumed' END,
                            CASE WHEN v_ev_type = 'roll_minted' THEN NULL ELSE v_ev_seq END
                        )
                        ON CONFLICT (match_id, turn_seq) WHERE turn_seq IS NOT NULL DO NOTHING;
                    END IF;
                END IF;
            END IF;
        END LOOP;
    END IF;

    RETURN jsonb_build_object(
        'ok', true,
        'seq', p_target_seq,
        'state', p_new_state
    );
END;
$$;

REVOKE ALL ON FUNCTION public.match_commit_checkpoint(uuid, integer, integer, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.match_commit_checkpoint(uuid, integer, integer, jsonb, jsonb) TO service_role;

COMMIT;
