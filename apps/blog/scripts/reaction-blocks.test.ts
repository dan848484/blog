import { compile } from "@mdx-js/mdx";
import { describe, expect, it } from "vitest";
import { manifestHashOf, reactionBlocksPlugin } from "./reaction-blocks.mjs";

type Block = { key: string; kind: string };

const build = async (mdx: string) => {
  const blocks: Block[] = [];
  const code = String(await compile(mdx, { outputFormat: "program", jsxImportSource: "react", remarkPlugins: [[reactionBlocksPlugin, blocks]] }));
  return { blocks, code };
};

const image = (alt: string) => `<Image src="https://example.com/a.jpg" alt="${alt}" caption="${alt}" />`;

describe("reactionBlocksPlugin", () => {
  it("finds paragraphs, headings, list items, images and carousels in order, and marks them", async () => {
    const { blocks, code } = await build(`# Title

First paragraph.

- item one
  - nested item
- item two

${image("a")}

<Carousel images={[{ src: "https://example.com/1.jpg", alt: "1" }, { src: "https://example.com/2.jpg", alt: "2" }]} />
`);
    expect(blocks.map((block) => block.kind)).toEqual(["heading", "paragraph", "list_item", "list_item", "list_item", "image", "carousel"]);
    for (const block of blocks) {
      expect(code).toContain(block.key);
    }
    expect(code).toMatch(/"data-block-key"/);
  });

  it("keeps the key when only the alt or caption of an image changes, and changes it when the src changes", async () => {
    const before = await build(image("old alt"));
    const after = await build(image("new alt"));
    expect(after.blocks).toEqual(before.blocks);
    const other = await build(`<Image src="https://example.com/b.jpg" alt="old alt" />`);
    expect(other.blocks[0].key).not.toBe(before.blocks[0].key);
  });

  it("gives identical paragraphs different keys and ignores markup and whitespace", async () => {
    const { blocks } = await build(`Same text.

Same   **text**.

Same text.`);
    const hashes = blocks.map((block) => block.key.split(":")[0]);
    expect(new Set(hashes).size).toBe(1);
    expect(blocks.map((block) => block.key.split(":")[1])).toEqual(["0", "1", "2"]);
  });

  it("leaves a nested list out of its parent's content, and skips code and block quotes", async () => {
    const withNested = await build(`- parent
  - child`);
    const parentOnly = await build(`- parent`);
    expect(withNested.blocks[0]).toEqual(parentOnly.blocks[0]);

    const { blocks } = await build(`> quoted text

\`\`\`js
const code = 1;
\`\`\`

<Table data={{ headers: ["a"], rows: [["1"]] }} />
`);
    expect(blocks).toEqual([]);
  });

  it("hashes the ordered keys and kinds into the manifest hash", async () => {
    const { blocks } = await build(`One.

Two.`);
    expect(manifestHashOf(blocks)).toMatch(/^[0-9a-f]{64}$/);
    expect(manifestHashOf(blocks)).toBe(manifestHashOf([...blocks]));
    expect(manifestHashOf(blocks)).not.toBe(manifestHashOf([...blocks].reverse()));
  });
});
