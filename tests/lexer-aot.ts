import { tokenize, FrontmatterAllowed } from "../output/rustc_lexer/src/lib.partial";

const source = await new Response(Bun.stdin).text();
const tokens = tokenize(source, FrontmatterAllowed.Yes);
let count = 0, bytes = 0;
for (let token = tokens.next(); token !== null; token = tokens.next()) {
  count++;
  bytes += token.len;
}
console.log(count, bytes);
