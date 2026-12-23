import {expect,test} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {similarity} from "../src/similarity";
import {Groups} from "../src/source-groups";
import {translate} from "../src/translate";
import {buildProbe} from "./native-audit";

const pair="pub struct Pair<Left, Right>(pub Left, pub Right);";
const source=pair+`
pub fn rotate<X, Y>(first: Pair<X, Y>, second: Pair<X, Y>) -> (Pair<Y, X>, Pair<Y, X>) {
    let Pair(left, right) = first;
    let Pair(other_left, other_right) = second;
    (Pair(right, other_left), Pair(other_right, left))
}
pub fn separate<X, Y>(fields: Pair<X, Y>) -> (X, Y) { (fields.0, fields.1) }
pub fn regroup<A, B>(one: A, two: B) -> (A, B) {
    let values = Pair(one, two);
    let Pair(first, second) = values;
    (first, second)
}`;

test("tuple struct constructors, field order and destructuring survive JIT and AOT",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-positional-"));
  try{
    const target=join(dir,"values.ts"),entry=join(dir,"main.ts");
    const ts=translate(source,target);
    expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
    expect(ts).toContain("class Pair<Left, Right>");
    expect(ts).toContain("new Pair<Y, X>(right, other_left)");
    expect(ts).toContain("const { v0: first, v1: second } = values;");
    await Bun.write(target,ts);
    await Bun.write(entry,`import {Pair,rotate,separate,regroup} from "./values";
const first=new Pair("🍑",false),second=new Pair("芒果",true);
const [a,b]=rotate(first,second);
console.log(a instanceof Pair,b instanceof Pair);
console.log(JSON.stringify([separate(a),separate(b),regroup(0,"🦀"),separate(first)]));`);
    const {probe,causes,log}=buildProbe(dir,entry);
    expect(causes,log).toBe(0);
    for(const cmd of [[process.execPath,entry],[probe]]){
      const result=Bun.spawnSync(cmd);
      expect(result.exitCode,result.stderr.toString()).toBe(0);
      expect(result.stdout.toString()).toBe('true true\n[[false,"芒果"],[true,"🍑"],[0,"🦀"],["🍑",false]]\n');
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},60_000);

test("positional fields can be tuples, private fields or borrowed strings",()=>{
  const ts=translate(`pub struct Window<U>(pub (U,U), pub(crate) U);
pub fn second<T>(item:Window<T>)->T{item.0.1}
pub fn outside<T>(item:Window<T>)->T{let Window(_,v)=item;v}`);
  expect(ts).toContain("public v0: readonly [U, U]");
  expect(ts).toContain("return item.v0[1]");
  expect(ts).toContain("{ v1: v } = item");
  expect(translate("struct Tag<T>(T);pub fn read<V>(v:V)->V{Tag(v).0}")).toContain("new Tag(v).v0");
  expect(translate("pub struct Text<'a>(&'a str);pub fn text<'b>(s:Text<'b>)->&'b str{s.0}"))
    .toContain("return s.v0;");
  expect(new Groups("0.1, x.0.1, 1..0.1").flat()).toEqual(["0.1",",","x",".","0",".","1",",","1","..","0.1"]);
  expect(translate("pub struct Wrapped(pub (bool,bool));fn main(){let x=Wrapped((true,false));println!(\"{}\",x.0.1);}"))
    .toContain("x[0][1]");
});

test("positional calls and patterns require the correct constructor, arity, fields and types",()=>{
  for(const change of [
    source.replace("other_left),","other_left, left),"),
    source.replace("Pair(right, other_left)","Pair(left, right)"),
    source.replace("Pair(left, right) = first","Pair(left) = first"),
    source.replace("Pair(left, right) = first","Pair(left, left) = first"),
    source.replace("Pair(left, right) = first","Other(left, right) = first"),
    source.replace("fields.1","fields.2"),
    source.replace("fields.1","fields.v1"),
    source.replace("Pair(one, two)","Pair { 0: one, 1: two }"),
    "struct Unknown(Missing);",
    "struct Tag<T>(T,T);fn bad<X,Y>(a:X,b:Y)->X{let x=Tag(a,b);x.0}",
    "struct Tag(bool);fn bad(value:Tag)->bool{let (v,)=value;v}",
  ])expect(()=>translate(change),change).toThrow();
});
