/** Material made by others that LiberiaLearn shows. The map's info button and the Credits page read the same record, so they cannot differ. */
export type Credit = {
  id: string; title: string; where: string; makers: string;
  sources: { label: string; href: string }[];
  /** More about the source, shown on the Credits page only. */
  more?: { label: string; href: string }[];
  changes: string; licence: { name: string; href: string };
};

/**
 * CC BY 3.0 IGO, section 4: name the makers and the title, give the licence address, and say that the work was adapted.
 * geoBoundaries also asks for its name with a link to its site. The original address is the one its record gives. The
 * newer catalog entry has the same makers, but nothing we could read says that it is the same dataset, so it is only "related".
 */
export const MAP_CREDIT: Credit = {
  id: "county-borders", title: "Liberia county borders", where: "The map on the home page and the county maps in lessons",
  makers: "United Nations Mission in Liberia (UNMIL) and OCHA Regional Office for West and Central Africa (ROWCA), via geoBoundaries (gbOpen Liberia ADM1, 2021, simplified)",
  sources: [
    { label: "Original data, at the address geoBoundaries gives", href: "https://data.humdata.org/dataset/liberia-admin-level-2-boundaries" },
    { label: "geoBoundaries", href: "https://www.geoboundaries.org" },
  ],
  more: [
    { label: "The geoBoundaries record of this dataset", href: "https://www.geoboundaries.org/api/current/gbOpen/LBR/ADM1/" },
    { label: "Related catalog entry: Liberia - Subnational Administrative Boundaries", href: "https://data.humdata.org/dataset/cod-ab-lbr" },
  ],
  changes: "We started from the simplified geoBoundaries version, then drew the borders as flat shapes, rounded them for the home page, and added color, movement and labels.",
  licence: { name: "Creative Commons Attribution 3.0 IGO (CC BY 3.0 IGO)", href: "https://creativecommons.org/licenses/by/3.0/igo/" },
};

export const CREDITS: readonly Credit[] = [
  MAP_CREDIT,
  {
    id: "human-heart", title: "Human Reference Atlas: male heart and male blood vasculature, version 1.3", where: "The 3D heart lab",
    makers: "Kristen Browne and Heidi Schlehlein, Human Reference Atlas (HuBMAP)",
    sources: [
      { label: "The heart", href: "https://purl.humanatlas.io/ref-organ/heart-male/v1.3" },
      { label: "The blood vessels", href: "https://purl.humanatlas.io/ref-organ/blood-vasculature-male/v1.3" },
    ],
    changes: "LiberiaLearn simplified the scan, colored it and added the movement. The additions are teaching aids and are not part of the scan.",
    licence: { name: "Creative Commons Attribution 4.0 (CC BY 4.0)", href: "https://creativecommons.org/licenses/by/4.0/" },
  },
  {
    id: "inter", title: "Inter typeface", where: "The letters on every page",
    makers: "The Inter Project Authors",
    sources: [{ label: "Inter", href: "https://github.com/rsms/inter" }],
    changes: "Not changed by LiberiaLearn.",
    licence: { name: "SIL Open Font License 1.1", href: "https://openfontlicense.org" },
  },
];
