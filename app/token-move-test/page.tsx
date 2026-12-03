import { notFound } from "next/navigation";
import TokenMoveTestClient from "./TokenMoveTestClient";

export default function TokenMoveTestPage() {
    if (process.env.NODE_ENV === "production") {
        notFound();
    }
    return <TokenMoveTestClient />;
}
