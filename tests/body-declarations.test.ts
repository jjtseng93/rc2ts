import {expect,test} from "bun:test";
import {bodyDeclarations} from "../src/body-declarations";
import {configuredItems,hostCfg,rustTokens} from "../src/rust";

const read=(source:string)=>bodyDeclarations(configuredItems(rustTokens(source,"docs"),hostCfg()).tokens);

test("ordered item grammar preserves the receiver, mixed parameters and a nested body",()=>{
  const items=read(`use crate::{Store as S, data::*};
    /// 資料 🦀
    #[derive(Debug)]
    pub(crate) struct Rows<'a, K, const N: usize> where K: Copy {
        key: &'a K,
        pub values: [K; N],
    }
    impl<'a,K: Copy,const N: usize> Access<K> for Rows<'a,K,N> {
        type Item = &'a K;
        fn find(&'a mut self, (index, _): (usize, usize)) -> Option<K> {
            let Some(selected) = self.values.get(index) else { return None };
            Some(*selected)
        }
    }`);
  expect(items.map(i=>i.kind)).toEqual(["use","struct","impl"]);
  const [u,s,d]=items;
  if(u.kind!=="use"||s.kind!=="struct"||d.kind!=="impl")throw Error("items");
  expect(u.uses.map(u=>[u.local,u.glob])).toEqual([["S",false],["",true]]);
  expect(s.notes.join(" ")).toContain("資料 🦀");
  expect(s.vis).toBe("crate");
  expect(s.attrs).toEqual([["derive","(","Debug",")"]]);
  expect(s.params.map(p=>p.kind)).toEqual(["lifetime","type","const"]);
  expect(s.predicates).toHaveLength(1);
  expect(s.fields.map(x=>[x.name,x.type.kind,x.vis])).toEqual([["key","reference",""],["values","array","pub"]]);
  expect(d.trait?.row.join("")).toBe("Access<K>");
  expect(d.self.row.join("")).toBe("Rows<'a,K,N>");
  const [assoc,fn]=d.items;
  if(assoc.kind!=="type"||fn.kind!=="fn")throw Error("members");
  expect(assoc.target?.row.join("")).toBe("&'aK");
  expect(fn.receiver).toMatchObject({kind:"mut",lifetime:"a"});
  expect(fn.args[0].pattern.kind).toBe("tuple");
  expect(fn.body?.[0]).toMatchObject({kind:"let",otherwise:{kind:"block"}});
  expect(fn.body?.[1]).toMatchObject({kind:"expr",semi:false,value:{kind:"call"}});
});

test("unit, tuple, record, enum, alias, constant and foreign signatures stay distinct",()=>{
  const items=read(`struct Flag;
    struct Cell<T>(pub T) where T: Copy;
    enum Token<T> { End, Empty(), Named {}, Pair(T, i32), Key { value:T } }
    trait Input = Read + Clone;
    type Bytes = [u8; 4];
    const BYTES: Bytes = [0; 4];
    unsafe extern "C" { safe fn add(v:i32, ...) -> i32; }
    mod child;
    mod inner { pub fn call() {} }`);
  expect(items.map(d=>d.kind)).toEqual(["struct","struct","enum","trait","type","const","extern","mod","mod"]);
  const [a,b,e,t,v,c,x,m,n]=items;
  expect(a).toMatchObject({form:"unit"});
  expect(b).toMatchObject({form:"tuple",fields:[{vis:"pub",name:"0"}]});
  if(e.kind!=="enum"||x.kind!=="extern")throw Error("declarations");
  expect(e.cases.map(c=>c.form)).toEqual(["unit","tuple","struct","tuple","struct"]);
  expect(t).toMatchObject({alias:true});
  expect(v).toMatchObject({target:{kind:"array"}});
  expect(c).toMatchObject({init:{kind:"array",count:{token:"4"}}});
  expect(x.items[0]).toMatchObject({modifiers:["safe"],kind:"fn",variadic:true});
  expect(m).toMatchObject({body:undefined});
  expect(n).toMatchObject({body:["pub","fn","call","(",")","{","}"]});
});

test("invalid or incomplete declarations are rejected even after an earlier valid declaration",()=>{
  for(const s of ["fn f(v) {}","struct A { v:i32, v:u32 }","mod source other;","impl T { fn f() { let v = ; } }",
    "struct Pair(T) huh;","const X: i32 = 4 5;","enum Choice { X blah }","fn bad(x:i32) -> {}"]){
    expect(()=>read("pub struct Valid; "+s),s).toThrow(SyntaxError);
  }
});
