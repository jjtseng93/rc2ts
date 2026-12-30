import {expect,test} from "bun:test";
import {BodyReader} from "../src/body-syntax";
import {patternBindings,readPattern,readPatternParameter} from "../src/body-pattern";
import {rustTokens} from "../src/rust";

const read=(source:string)=>readPattern(rustTokens(source));
const param=(source:string)=>readPatternParameter(rustTokens(source));
const names=(source:string)=>[...patternBindings(read(source)).keys()];

test("body patterns keep source positions, aliases, binding modes and shorthand fields",()=>{
  const row=rustTokens("whole @ Msg::Move { #[allow(unused)] ref mut 值, target: &(r#type, _), .. }");
  const p=readPattern(row);
  expect(p).toMatchObject({kind:"binding",at:0,end:row.length,name:"whole",byRef:false,mutable:false,
    sub:{kind:"struct",path:{segments:["Msg","Move"]},rest:true,fields:[
      {name:"值",shorthand:true,attrs:[["allow","(","unused",")"]],pattern:{kind:"binding",name:"值",byRef:true,mutable:true}},
      {name:"target",shorthand:false,attrs:[],pattern:{kind:"ref",mutable:false,inner:{kind:"tuple",items:[
        {kind:"binding",name:"r#type"},{kind:"wild"}
      ]}}}
    ]}});
  const bindings=patternBindings(p);
  expect([...bindings.keys()]).toEqual(["whole","值","type"]);
  const v=bindings.get("值")!;
  expect(row.slice(v.at,v.end)).toEqual(["ref","mut","值"]);
  expect(bindings.get("type")!.name).toBe("r#type");
  expect(read("Pair { 0: mut x, 1: y, }")).toMatchObject({kind:"struct",rest:false,fields:[
    {name:"0",pattern:{kind:"binding",mutable:true}},{name:"1",pattern:{name:"y"}}
  ]});
  expect(read("&&mut x")).toMatchObject({kind:"ref",mutable:false,inner:{kind:"ref",mutable:true,inner:{name:"x"}}});
  expect(read("ref pin const x")).toMatchObject({kind:"binding",byRef:true,pinned:true,mutable:false});
});

test("groups, tuples, constructors, slices and path arguments remain distinct",()=>{
  expect(read("()")).toMatchObject({kind:"tuple",items:[]});
  expect(read("(x)")).toMatchObject({kind:"group",inner:{kind:"binding",name:"x"}});
  expect(read("(x,)")).toMatchObject({kind:"tuple",items:[{name:"x"}]});
  expect(read("(..)")).toMatchObject({kind:"tuple",items:[{kind:"rest"}]});
  expect(read("::pkg::Pair::<Vec<T>,U>(head, .., tail)")).toMatchObject({kind:"ctor",
    path:{segments:["","pkg","Pair"],args:[[],[],[["Vec","<","T",">"],["U"]]]},
    items:[{name:"head"},{kind:"rest"},{name:"tail"}]});
  expect(read("<T as Trait<U>>::VALUE")).toMatchObject({kind:"path",
    path:{segments:["VALUE"],qualifier:["T","as","Trait","<","U",">"]}});
  expect(read("Self")).toMatchObject({kind:"path",path:{segments:["Self"]}});
  expect(read("[first, ref middle @ .., last]")).toMatchObject({kind:"slice",items:[
    {name:"first"},{name:"middle",byRef:true,sub:{kind:"rest"}},{name:"last"}
  ]});
  expect(names("[(first, _), ref middle @ .., last]")).toEqual(["first","middle","last"]);
  expect(read("Foo()")).toMatchObject({kind:"ctor",items:[]});
  expect(read("Foo {}")).toMatchObject({kind:"struct",fields:[],rest:false});
});

test("literal bounds, inclusive and half-open ranges and explicit alternatives",()=>{
  expect(read("x @ -0x10i32..=MAX")).toMatchObject({kind:"binding",name:"x",sub:{kind:"range",op:"..=",
    start:{kind:"literal",token:"0x10i32",negative:true},stop:{kind:"path",path:{segments:["MAX"]}}}});
  expect(names("x @ ..=MAX")).toEqual(["x"]);
  expect(read("A::LOW..")).toMatchObject({kind:"range",op:"..",start:{path:{segments:["A","LOW"]}}});
  expect(read("1...5")).toMatchObject({kind:"range",op:"...",stop:{token:"5"}});
  expect(read("const { MIN + 1 }..END")).toMatchObject({kind:"range",start:{kind:"const",input:["MIN","+","1"]}});
  expect(read("| 'a'..='z' | '🦀' | b'_'")).toMatchObject({kind:"or",leading:true,items:[
    {kind:"range",start:{token:"'a'"},stop:{token:"'z'"}},{kind:"literal",token:"'🦀'"},{kind:"literal",token:"b'_'"}
  ]});
  for(const text of ['"漢字🦀"','r##"[] , |"##','br#"test"#',"false","-2.5f32"])
    expect(read(text).kind).toBe("literal");
  expect(read("x @ A | B")).toMatchObject({kind:"or",leading:false,items:[
    {kind:"binding",name:"x",sub:{name:"A"}},{name:"B"}
  ]});
  expect(read("x @ (A | B)")).toMatchObject({kind:"binding",sub:{kind:"group",inner:{kind:"or"}}});
});

test("name resolution precedes checking the bindings of alternatives",()=>{
  const p=read("Zero | One | Empty {}");
  expect(()=>patternBindings(p)).toThrow(SyntaxError);
  expect(patternBindings(p,n=>n==="Zero"||n==="One").size).toBe(0);
  expect(names("Some((ref x, y)) | Other { y, x: ref x }")).toEqual(["x","y"]);
  expect(names("(Foo::X, Bar::Y)")).toEqual([]);
  expect(names("Capitalized")).toEqual(["Capitalized"]);
  for(const text of ["(x,x)","(x,r#x)","(é,é)","x @ Some(x)","A(x) | B","A(x) | B(y)",
    "A(ref x) | B(x)","A(mut x) | B(ref mut x)","A(ref x) | B(ref mut x)","(x, A(x) | B(x))"])
    expect(()=>patternBindings(read(text)),text).toThrow(SyntaxError);
  const macro=read("err_invalid!(Missing { value, .. })");
  expect(macro).toMatchObject({kind:"macro",delimiter:"(",input:["Missing","{","value",",","..","}"]});
  expect(()=>patternBindings(macro)).toThrow(SyntaxError);
});

test("BodyReader supplies complete patterns and annotated closure parameters",()=>{
  const stmts=new BodyReader(rustTokens(`
    let Some(ref mut item) = list.get(i) else { return };
    if let Some(v) = item && v.ok() { take(v) }
    for (i, &value) in list.iter().enumerate() { f(i, value); }
    list.map(|&(ref x,y): &(X,Y)| match y {
      Foo::Item { n: v, .. } if v > 0 => v,
      _ => 0,
    })
  `)).read();
  const [a,b,c,d]=stmts;
  if(a.kind!=="let"||b.kind!=="expr"||b.value.kind!=="if"||b.value.test.kind!=="binary"||
      b.value.test.lhs.kind!=="bind"||c.kind!=="expr"||c.value.kind!=="loop"||
      d.kind!=="expr"||d.value.kind!=="call")throw Error("unexpected body");
  expect(readPattern(a.pattern)).toMatchObject({kind:"ctor",items:[{name:"item",mutable:true,byRef:true}]});
  expect(readPattern(b.value.test.lhs.pattern)).toMatchObject({kind:"ctor",items:[{name:"v"}]});
  expect(readPattern(c.value.pattern!)).toMatchObject({kind:"tuple",items:[{name:"i"},{kind:"ref",inner:{name:"value"}}]});
  const f=d.value.args[0];
  if(f.kind!=="closure"||f.body.kind!=="match")throw Error("unexpected closure");
  const arg=readPatternParameter(f.params[0]);
  expect(arg.annotation).toEqual(["&","(","X",",","Y",")"]);
  expect([...patternBindings(arg.pattern).keys()]).toEqual(["x","y"]);
  expect(f.body.arms.map(a=>readPattern(a.pattern).kind)).toEqual(["struct","wild"]);
  expect(f.body.arms[0].guard?.kind).toBe("binary");
  expect(param("#[allow(unused)] Pair(x,y): Pair<A,B>")).toMatchObject({
    attrs:[["allow","(","unused",")"]],pattern:{kind:"ctor",at:7},annotation:["Pair","<","A",",","B",">"]});
  expect(param("mut self: Box<Self>")).toMatchObject({pattern:{kind:"binding",name:"self",mutable:true},annotation:["Box","<","Self",">"]});
  expect(param("&'a mut self")).toMatchObject({pattern:{kind:"ref",lifetime:"a",mutable:true,inner:{name:"self"}}});
});

test("incomplete, ambiguous and misplaced patterns fail closed",()=>{
  for(const text of ["","..","...","..=","x @ ..","x @","_ @ y","mut _","ref mut","mut ref x","x y","A::",
    "A(x","A(,)","A(x,,y)","[x,..,..]","(a,..,..)","Foo { .., x }","Foo { x: }","Foo { x, x }",
    "Foo { x, r#x }","Foo { 0 }","Foo { ref x: y }","Foo { x @ y }","Foo { .., }","A |","|","A || B",
    "ref X::Y","1..=","..=true","0..=1..2","-x","&0..2","[1..]","[x @ .. | y]","[a,b)",
    "f!([)]","A::<,T>::X","r#self","x: T","A(x) if cond","let x","_ + 1"])
    expect(()=>read(text),text).toThrow(SyntaxError);
  for(const text of ["x:","x::","x:Vec<T","x: T, other: U","x: A = y","x: &","x: Foo::","x | y","&mut self: Box<Self>"])
    expect(()=>param(text),text).toThrow(SyntaxError);
});
