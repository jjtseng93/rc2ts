import {expect,test} from "bun:test";
import {attrFragment} from "../src/attr-fragment";
import {ParseSess} from "../src/parse-compat";
import {AttrId} from "../src/ast";
import {AttrStyle} from "../output/rustc_ast/src/ast.partial";
import {CommentKind} from "../output/rustc_ast/src/token.partial";
import {mk_doc_comment} from "../output/rustc_ast/src/attr/mod.partial";

test("attribute generator follows upstream counter and doc fields",async()=>{
  const {target,ts}=await attrFragment();
  expect(await Bun.file(target).text()).toBe(ts);
  const source=await Bun.file("compiler/rustc_ast/src/attr/mod.rs").text();
  const changed=await attrFragment(source.replace("AttrIdGenerator(AtomicU32::new(0))","AttrIdGenerator(AtomicU32::new(4))")
    .replace("self.0.fetch_add(1, Ordering::Relaxed)","self.0.fetch_add(2, Ordering::Relaxed)"));
  expect(changed.ts).toContain("AtomicU32.new(4)");
  expect(changed.ts).toContain("fetch_add(2, Ordering.Relaxed)");
  expect(AttrId.from_u32(0xffff_ff00)).toBe(0xffff_ff00);
  expect(()=>AttrId.from_u32(0xffff_ff01)).toThrow(RangeError);
});

test("each parse session owns the ID sequence, doc text is not normalized",()=>{
  const a=new ParseSess(),b=new ParseSess(),text="e\u0301中文👨‍👩‍👧🇹🇼",span={lo:11,hi:11+Buffer.byteLength(text)+5};
  for(const [psess,id] of [[a,0],[a,1],[b,0],[a,2]] as const){
    const doc=mk_doc_comment(psess.attr_id_generator,CommentKind.Block,AttrStyle.Inner,text,span);
    expect(doc).toMatchObject({id,span,style:AttrStyle.Inner,kind:{first:CommentKind.Block,second:text}});
  }
});
