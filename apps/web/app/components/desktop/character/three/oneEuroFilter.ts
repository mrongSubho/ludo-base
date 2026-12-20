/**
 * Zero-dependency One-Euro low-pass filter (Casiez et al., CHI 2012) for
 * jitter-free real-time webcam blendshape & head-pose smoothing.
 */
function smoothingFactor(te: number, cutoff: number): number {
    const r = 2 * Math.PI * cutoff * te;
    return r / (r + 1);
}

function expSmooth(alpha: number, x: number, prev: number): number {
    return alpha * x + (1 - alpha) * prev;
}

export class OneEuroFilter {
    private readonly minCutoff: number;
    private readonly beta: number;
    private readonly dCutoff: number;
    private prevX: number | null = null;
    private prevDx = 0;

    constructor(minCutoff = 1.4, beta = 0.08, dCutoff = 1.0) {
        this.minCutoff = minCutoff;
        this.beta = beta;
        this.dCutoff = dCutoff;
    }

    filter(value: number, dtSec: number): number {
        const te = Math.max(0.001, Math.min(0.25, dtSec));
        if (this.prevX === null) {
            this.prevX = value;
            this.prevDx = 0;
            return value;
        }
        const dx = (value - this.prevX) / te;
        const edx = expSmooth(smoothingFactor(te, this.dCutoff), dx, this.prevDx);
        const cutoff = this.minCutoff + this.beta * Math.abs(edx);
        const xHat = expSmooth(smoothingFactor(te, cutoff), value, this.prevX);
        this.prevX = xHat;
        this.prevDx = edx;
        return xHat;
    }

    reset(): void {
        this.prevX = null;
        this.prevDx = 0;
    }
}

/** Preallocated multi-channel filter bank (52 ARKit weights + 3 head Euler angles). */
export class OneEuroFilterBank {
    private readonly filters: OneEuroFilter[];

    constructor(count: number, minCutoff = 1.4, beta = 0.08, dCutoff = 1.0) {
        this.filters = Array.from({ length: count }, () => new OneEuroFilter(minCutoff, beta, dCutoff));
    }

    filterAt(index: number, value: number, dtSec: number): number {
        return this.filters[index].filter(value, dtSec);
    }

    resetAll(): void {
        for (const f of this.filters) f.reset();
    }
}
