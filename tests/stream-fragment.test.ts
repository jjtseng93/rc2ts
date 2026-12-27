import { expect,test } from "bun:test";
import { streamFragment } from "../src/stream-fragment";
import { Vec,Pair,Quad } from "../src/stream";
import { TokenKind as K,Delimiter } from "../output/rustc_ast/src/token.partial";
import { TokenTree,TokenStream,TokenTreeCursor,DelimSpacing,DelimSpan,Spacing } from "../output/rustc_ast/src/tokenstream.partial";

test("tokenstream definitions regenerate from Rust",async()=>{
  const {target,ts}=await streamFragment();
  expect(await Bun.file(target).text()).toBe(ts);
});

test("the shared empty stream remains empty and newly shared vectors stop accepting writes",()=>{
  const empty=TokenStream.new(Vec.new());
  expect(empty).toBe(TokenStream.default());
  expect(empty.is_empty()).toBe(true);
  expect(empty.get(0)).toBeNull();
  const v=Vec.of<TokenTree>(TokenTree.token_alone(K.Eq,{lo:0,hi:1}));
  const stream=TokenStream.new(v);
  expect(()=>v.push(TokenTree.token_joint(K.Gt,{lo:1,hi:2}))).toThrow("shared vector");
  expect(stream.len()).toBe(1);
  expect(stream.get(1)).toBeNull();
});

test("cursor lookahead stays within the current stream and leaves the position unchanged",()=>{
  const open={lo:1,hi:2},close={lo:3,hi:4};
  const span=DelimSpan.from_pair(open,close);
  expect(span.entire()).toEqual({lo:1,hi:4});
  expect(DelimSpan.from_single(open).entire()).toEqual(open);
  const spacing=DelimSpacing.new(Spacing.Joint,Spacing.JointHidden);
  const nested=TokenStream.token_alone(K.Eq,{lo:2,hi:3});
  const group=TokenTree.Delimited(span,spacing,Delimiter.Bracket,nested);
  const leaf=TokenTree.token_joint_hidden(K.Bang,{lo:0,hi:1});
  expect(group).toBeInstanceOf(Quad);
  expect(leaf).toBeInstanceOf(Pair);
  const trees=Vec.of<TokenTree>(leaf);
  trees.push(group);
  const cursor=TokenTreeCursor.new(TokenStream.new(trees));
  expect(()=>cursor.curr()).toThrow();
  expect(()=>cursor.look_ahead(0)).toThrow();
  expect(cursor.look_ahead(2)).toBe(group);
  expect(cursor.next()).toBe(leaf);
  cursor.bump();
  expect(cursor.curr()).toBe(leaf);
  expect(cursor.next()).toBe(group);
  expect(cursor.look_ahead(2)).toBeNull();
  cursor.bump_to_end();
  expect(cursor.curr()).toBe(group);
  expect(cursor.next()).toBeNull();
});

test("cursor lowering reads its spacing and span choices from Rust",async()=>{
  const rs=await Bun.file("compiler/rustc_ast/src/tokenstream.rs").text();
  const {ts}=await streamFragment(rs.replace("token::Eof, DUMMY_SP), Spacing::Alone","token::Eof, DUMMY_SP), Spacing::Joint")
    .replace("as_open_token_kind(), sp.open","as_open_token_kind(), sp.close"));
  expect(ts).toContain("Token.new(token.TokenKind.Eof, DUMMY_SP), Spacing.Joint");
  expect(ts).toContain("as_open_token_kind(delim), sp.close");
});

test("borrowed token iterators preserve groups, peek and exact remaining size",async()=>{
  const sp={lo:0,hi:1};
  const leaf=TokenTree.token_alone(K.Bang,sp);
  const group=TokenTree.Delimited(DelimSpan.from_single(sp),DelimSpacing.new(Spacing.Joint,Spacing.Alone),
    Delimiter.Bracket,TokenStream.token_alone(K.Eq,sp));
  const v=Vec.of<TokenTree>(leaf);
  v.push(group);
  const stream=TokenStream.new(v),it=stream.iter(),other=stream.iter();
  expect(it.size_hint()).toEqual([2,2]);
  expect(it.peek()).toBe(leaf);
  expect(it.next()).toBe(leaf);
  expect(other.next()).toBe(leaf);
  expect(it.peek()).toBe(group);
  expect(it.size_hint()).toEqual([1,1]);
  expect(it.next()).toBe(group);
  expect(it.peek()).toBeNull();
  expect(it.next()).toBeNull();
  expect(it.next()).toBeNull();
  expect(it.size_hint()).toEqual([0,0]);
  const rust=await Bun.file("compiler/rustc_ast/src/tokenstream.rs").text();
  await expect(streamFragment(rust.replace("self.0.as_slice().first()","self.0.next()"))).rejects.toThrow();
});
