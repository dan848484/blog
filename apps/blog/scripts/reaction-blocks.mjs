// Remark plugin that finds the reactable blocks of a post, computes their block keys and marks them with
// `data-block-key`. Design: docs/design-doc/20261018_line_reactions/index.md (section 4).
//
// Reactable blocks: paragraphs (not inside a list item), headings, list items (a nested list's items are their own
// blocks and are left out of the parent's content), <Image> and <Carousel>. Code blocks, tables, block quotes and
// other components are not reactable.
import { createHash } from "node:crypto";

const SKIPPED_TYPES = new Set(["blockquote", "code", "table", "html", "yaml", "mdxjsEsm", "mdxFlowExpression"]);

const sha256 = (value) => createHash("sha256").update(value).digest("hex");

// Plain text: Unicode NFC, whitespace collapsed, markup removed.
const normalizeText = (text) => text.normalize("NFC").replace(/\s+/g, " ").trim();

const plainText = (node) => {
  if (node.type === "text" || node.type === "inlineCode") {
    return node.value;
  }
  if (node.type === "break") {
    return " ";
  }
  if (!Array.isArray(node.children)) {
    return "";
  }
  return node.children.map(plainText).join("");
};

const findAttribute = (node, name) => node.attributes?.find((attribute) => attribute.type === "mdxJsxAttribute" && attribute.name === name);

// The `src` of every image in `images={[{ src: "..." }, ...]}`, or null when the expression is not a plain literal.
const carouselSources = (node) => {
  const expression = findAttribute(node, "images")?.value?.data?.estree?.body?.[0]?.expression;
  if (expression?.type !== "ArrayExpression") {
    return null;
  }
  const sources = [];
  for (const element of expression.elements) {
    if (element?.type !== "ObjectExpression") {
      return null;
    }
    const property = element.properties.find(
      (candidate) => candidate.type === "Property" && (candidate.key.name === "src" || candidate.key.value === "src"),
    );
    if (property?.value.type !== "Literal" || typeof property.value.value !== "string") {
      return null;
    }
    sources.push(property.value.value);
  }
  return sources;
};

// Returns { kind, content } for a JSX block, or null when it is not reactable or its source is not a literal.
const jsxBlock = (node) => {
  if (node.name === "Image") {
    const src = findAttribute(node, "src")?.value;
    return typeof src === "string" ? { kind: "image", content: src } : null;
  }
  if (node.name === "Carousel") {
    const sources = carouselSources(node);
    return sources && sources.length > 0 ? { kind: "carousel", content: sources.join("\n") } : null;
  }
  return null;
};

// `blocks` receives { key, kind } for each block in document order.
export const reactionBlocksPlugin = (blocks) => (tree) => {
  const seen = new Map();

  const addBlock = (node, kind, content) => {
    const hash = sha256(`${kind}\n${content}`).slice(0, 12);
    // Identical blocks get different keys through the occurrence index.
    const occurrence = seen.get(hash) ?? 0;
    seen.set(hash, occurrence + 1);
    const key = `${hash}:${occurrence}`;
    blocks.push({ key, kind });

    if (node.type === "mdxJsxFlowElement") {
      node.attributes.push({ type: "mdxJsxAttribute", name: "data-block-key", value: key });
    } else {
      node.data = { ...node.data, hProperties: { ...node.data?.hProperties, "data-block-key": key } };
    }
  };

  const addTextBlock = (node, kind, text) => {
    const content = normalizeText(text);
    if (content !== "") {
      addBlock(node, kind, content);
    }
  };

  const walk = (node, insideListItem) => {
    if (SKIPPED_TYPES.has(node.type)) {
      return;
    }
    switch (node.type) {
      case "paragraph":
        if (!insideListItem) {
          addTextBlock(node, "paragraph", plainText(node));
        }
        return;
      case "heading":
        addTextBlock(node, "heading", plainText(node));
        return;
      case "listItem":
        addTextBlock(
          node,
          "list_item",
          node.children
            .filter((child) => child.type !== "list")
            .map(plainText)
            .join(" "),
        );
        node.children.forEach((child) => walk(child, true));
        return;
      case "mdxJsxFlowElement": {
        const block = jsxBlock(node);
        if (block) {
          addBlock(node, block.kind, block.content);
        } else if (node.name === "Image" || node.name === "Carousel") {
          console.warn(`reaction-blocks: <${node.name}> has no literal source, so it cannot be reacted to`);
        }
        return;
      }
      default:
        node.children?.forEach((child) => walk(child, insideListItem));
    }
  };

  walk(tree, false);
};

// Hash of the ordered key/kind list: the blog and the reactions Worker compare manifests by it.
export const manifestHashOf = (blocks) => sha256(blocks.map(({ key, kind }) => `${key}\t${kind}`).join("\n"));
