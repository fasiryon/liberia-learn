import { createRoot } from "react-dom/client";
import "../../app/globals.css";
import { FrontPage } from "@/components/public/FrontPage";
import CreditsPage from "@/app/legal/credits/page";

const asked = new URLSearchParams(location.search);
createRoot(document.getElementById("root")!).render(asked.get("page") === "credits" ? <CreditsPage /> : <FrontPage initialMode={asked.get("mode") === "dark" ? "dark" : "light"} />);
