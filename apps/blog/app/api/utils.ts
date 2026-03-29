export const decodeBase64Url = (input: string) => {
  return Buffer.from(input.replace(/-/g, "+").replace(/_/g, "/"), "base64");
};

export const encodeBase64Url = (input: Buffer) => {
  return input.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
