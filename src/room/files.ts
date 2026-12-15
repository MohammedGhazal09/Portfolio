import { SMALL } from "./quality";

const urls = import.meta.glob<string>("./assets/**/*", { eager: true, query: "?url", import: "default" });

/** URL of a file in `assets`. It carries the content's hash, so a re-bake reaches browsers that hold the old one. Small machines get its `_lite` twin, if it has one. */
export const file = (name: string) => (SMALL && urls[`./assets/${name.replace(/\.(\w+)$/, "_lite.$1")}`]) || urls[`./assets/${name}`];
