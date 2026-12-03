const urls = import.meta.glob<string>("./assets/**/*", { eager: true, query: "?url", import: "default" });

/** URL of a file in `assets`. It carries the content's hash, so a re-bake reaches browsers that hold the old one. */
export const file = (name: string) => urls[`./assets/${name}`];
