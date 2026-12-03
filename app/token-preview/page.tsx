import { notFound } from "next/navigation";
import TokenPreviewClient from "./TokenPreviewClient";

export default function TokenPreviewPage() {
    if (process.env.NODE_ENV === "production") {
        notFound();
    }
    return <TokenPreviewClient />;
}
