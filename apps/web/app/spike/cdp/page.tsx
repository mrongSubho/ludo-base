import { notFound } from "next/navigation";
import CdpSpikeClient from "./CdpSpikeClient";

export default function CdpSpikePage() {
    if (process.env.NODE_ENV === "production") {
        notFound();
    }
    return <CdpSpikeClient />;
}
