import { createRoot } from "react-dom/client";
import { SupportGate } from "../../src/features/Support/SupportGate";

createRoot(document.getElementById("root")!).render(<SupportGate source="contact" email="help@example.invalid"/>);
