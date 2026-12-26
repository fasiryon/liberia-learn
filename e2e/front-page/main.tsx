import { createRoot } from "react-dom/client";
import "../../app/globals.css";
import { FrontPage } from "@/components/public/FrontPage";

createRoot(document.getElementById("root")!).render(<FrontPage initialMode={new URLSearchParams(location.search).get("mode") === "dark" ? "dark" : "light"} />);
