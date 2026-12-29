// @vitest-environment jsdom
// The home page map uses borders under CC BY 3.0 IGO. The visible sentence is gone; the credit itself must never be.
import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CreditsPage from "@/app/legal/credits/page";
import { LegalFooter } from "@/components/LegalFooter";
import { LiberiaVisionMap } from "@/components/public/LiberiaVisionMap";
import { CREDITS, MAP_CREDIT } from "@/lib/legal/credits";
import { heartG9Definition } from "@/lib/interactive-labs/v2/definitions/heart";

vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({ refresh: vi.fn() }) }));
const text = (html: string) => { const box = document.createElement("div"); box.innerHTML = html; return box; };
const needed = [MAP_CREDIT.title, "UNMIL", "ROWCA", "geoBoundaries", MAP_CREDIT.changes, MAP_CREDIT.licence.name];
const addresses = ["https://data.humdata.org/dataset/liberia-admin-level-2-boundaries", "https://www.geoboundaries.org", "https://creativecommons.org/licenses/by/3.0/igo/"];

describe("what the licence asks for", () => {
  it.each([["the map, before any script runs", () => renderToStaticMarkup(<LiberiaVisionMap />)], ["the Credits page", () => renderToStaticMarkup(<CreditsPage />)]])("%s names the makers, the source, the change and the licence", (_, html) => {
    const box = text(html());
    for (const words of needed) expect(box.textContent).toContain(words);
    const links = [...box.querySelectorAll("a")].map((link) => link.getAttribute("href"));
    for (const address of addresses) expect(links).toContain(address);
  });
  it("names the exact dataset, and calls the newer catalog entry only related", () => {
    const geography = JSON.parse(readFileSync("lib/learner-experience/geography/liberia-adm1-2021.json", "utf8")).source;
    expect([geography.dataset, geography.representedYear]).toEqual(["geoBoundaries gbOpen LBR ADM1 (simplified)", 2021]);
    expect(MAP_CREDIT.makers).toContain("gbOpen Liberia ADM1, 2021, simplified");
    expect(renderToStaticMarkup(<LiberiaVisionMap />)).not.toContain("cod-ab-lbr");
    expect(text(renderToStaticMarkup(<CreditsPage />)).querySelector('a[href$="cod-ab-lbr"]')!.textContent).toMatch(/^Related catalog entry/);
  });
  it("the Credits page shows every credit alike, with a licence, and claims no endorsement", () => {
    const box = text(renderToStaticMarkup(<CreditsPage />));
    for (const credit of CREDITS) {
      const part = box.querySelector(`#${credit.id}`)!;
      expect([...part.querySelectorAll("dt")].map((term) => term.textContent)).toEqual(["Where we use it", "Made by", "Source", "Changes", "License"]);
      expect(part.querySelector('a[rel="license"]')!.getAttribute("href")).toBe(credit.licence.href);
    }
    expect(box.textContent).toContain("They have not reviewed or endorsed LiberiaLearn.");
  });
  it("the footer of every public and signed-in page leads there", () => {
    for (const variant of ["public", "portal"] as const) expect(text(renderToStaticMarkup(<LegalFooter variant={variant} />)).querySelector('a[href="/legal/credits"]')!.textContent).toBe("Credits & Licensing");
  });
  it("the heart lab and the Credits page name the same makers and sources", () => {
    const lab = heartG9Definition.fidelity!.credit!, page = CREDITS.find((credit) => credit.id === "human-heart")!;
    expect(lab.text).toContain("Kristen Browne and Heidi Schlehlein"); expect(page.makers).toContain("Kristen Browne and Heidi Schlehlein");
    expect(lab.links.map((link) => link.href)).toEqual([...page.sources.map((source) => source.href), page.licence.href]);
  });
});

describe("the info button", () => {
  let root: Root, host: HTMLDivElement;
  beforeEach(async () => { (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true; host = document.body.appendChild(document.createElement("div")); root = createRoot(host); await act(async () => { root.render(<LiberiaVisionMap />); }); });
  afterEach(async () => { await act(async () => { root.unmount(); }); host.remove(); });
  const box = () => host.querySelector("details")!;
  it("starts closed, has a name, and no credit sentence stands under the map", () => {
    expect(box().open).toBe(false);
    expect(box().querySelector("summary")!.getAttribute("aria-label")).toBe("Map source and license");
    expect(host.querySelector("figcaption")!.textContent).toBe("Every county. Every classroom. One standard.Our vision for Liberia.");
  });
  it("closes with Escape and gives the focus back, and closes on a press elsewhere but not inside", () => {
    box().open = true; box().querySelector("a")!.focus();
    box().querySelector("p")!.dispatchEvent(new Event("pointerdown", { bubbles: true })); expect(box().open).toBe(true);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); expect(box().open).toBe(false);
    expect(document.activeElement).toBe(box().querySelector("summary"));
    box().open = true; document.body.dispatchEvent(new Event("pointerdown", { bubbles: true })); expect(box().open).toBe(false);
  });
});

it("the borders still carry their licence record in the source file", () => {
  expect(readFileSync("lib/learner-experience/geography/liberia-adm1-2021.json", "utf8")).toContain("CC BY 3.0 IGO");
});
