import {expect,test} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {bodyDeclarations} from "../src/body-declarations";
import {renderData,type DataOptions} from "../src/body-data";
import {parameterId} from "../src/body-values";
import {rustTokens} from "../src/rust";
import {similarity} from "../src/similarity";
import {auditProbe,buildProbe} from "./native-audit";

function render(rs:string,methods:string[]=[],opts:Partial<DataOptions>={}){
  const [d,extra]=bodyDeclarations(rustTokens(rs));
  if(extra||d.kind!=="struct"&&d.kind!=="union"&&d.kind!=="enum")throw SyntaxError("expected a single data declaration");
  const args=d.params.length?"<"+d.params.map(parameterId).join(", ")+">":"";
  return renderData(d,{exported:d.vis==="pub",params:args,args,methods,field:f=>{
    const type=f.type.row.join("");
    return type==="i32"?"number":type==="String"?"string":type;
  },...opts});
}

test("named, tuple and unit structures preserve their construction forms",()=>{
  const rs="pub struct Coordinates<T> { pub row: T, pub column: T, pub note: String }";
  const ts=render(rs);
  expect(ts).toBe("export type Coordinates<T> = {\n    row: T,\n    column: T,\n    note: string,\n};");
  expect(similarity(rs,ts)).toBeGreaterThanOrEqual(.6);
  expect(render("struct Marker;")).toBe("class Marker {}");
  expect(render("struct Empty();")).toContain("constructor() {}");
  expect(render("struct Empty {}")).toBe("type Empty = {};");
  expect(render("struct Tokens<'a,T>(T, &'a str);",[],{field:f=>f.type.kind==="reference"?"string":"T"}))
    .toContain("class Tokens<$a, T> {\n    constructor(public _0: T, public _1: string)");
  const cls=render("struct S<T> { #[allow(unused)] r#type: T, 行:i32 }",
    ["read(): T { return this.type; }"],{params:"<T extends string>"});
  expect(cls).toContain("class S<T extends string>");
  expect(cls).toContain("constructor(fields: { type: T, 行: number })");
  expect(cls).toContain("this.行 = fields.行;");
  expect(cls).toContain("read(): T { return this.type; }");
});

test("numeric enums check explicit, implicit and external discriminants exactly",()=>{
  const source="pub enum Color {Red, Blue = 12, Yellow}";
  const ts=render(source);
  expect(ts).toBe("export enum Color {\n    Red,\n    Blue = 12,\n    Yellow,\n}");
  expect(similarity(source,ts)).toBeGreaterThanOrEqual(.6);
  expect(render("enum Never {}")).toBe("type Never = never;");
  expect(render("enum Letter { Start = 0x4_1, Next, Lower = 0b1100001, }")).toContain("Start = 0x4_1,");
  expect(render("enum Delta { Down = -0x02, Near, Up = 2, Far }")).toContain("type Delta = -2 | -1 | 2 | 3;");
  expect(render("enum Index { Start = FIRST, Next }",[],{discriminant:()=>"0o10"})).toContain("Start = 0o10,");
  expect(()=>render("enum Index { Start = FIRST }",[],{discriminant:()=>"1.5"})).toThrow(SyntaxError);
  expect(()=>render("enum Index { Start = FIRST }",[],{discriminant:()=>"9007199254740992"})).toThrow(SyntaxError);
});

test("mixed variants retain generic declarations and distinguish a unit from zero fields",()=>{
  const ts=render("pub enum Packet<T> {Empty, First(T), Named { value:T }, Z(), Nil{}}",
    [],{params:"<T extends number>"});
  expect(ts).toContain('export type Packet<T extends number> =');
  expect(ts).toContain('Empty: { tag: "Empty" },');
  expect(ts).toContain('First<T extends number>(_0: T): Packet<T>');
  expect(ts).toContain('Named<T extends number>(fields: { value: T }): Packet<T>');
  expect(ts).toContain('Z<T extends number>(): Packet<T>');
  expect(ts).toContain('Nil<T extends number>(fields: {}): Packet<T>');
  expect(ts).not.toContain("class ");
  expect(render("enum E { A(i32), B }",["read(this:E):number{return this.tag==='B'?0:this._0;}"]))
    .toContain('Object.assign(new $E(), { tag: "A" as const, _0 })');
});

test("invalid layout, members, discriminants and unresolved methods fail closed",()=>{
  for(const source of [
    "union U { a:i32,b:i32 }","struct Invalid { value: i32 = 2 }","struct P(#[custom] i32);",
    "struct S{ __proto__:i32 }","enum E { V{tag:i32} }","enum E { A, A }","enum E { A, A(i32) }",
    "enum E { A = 2, B, C = 3 }","enum E { A = 9007199254740991, B }","enum E { A = -2, B = -2 }",
    "enum E { V = UNRESOLVED }","enum E { #[custom] V }","enum E { A, V(pub i32) }",
    "enum E { V(i32) = 1 }","enum E<T> {A,B}","enum Object { __proto__, Other }",
  ])expect(()=>render(source),source).toThrow(SyntaxError);
  expect(()=>render("struct T<X>(X);",[],{args:""})).toThrow(SyntaxError);
  expect(()=>render("struct S { x:i32 }",["x(){return 2;}"])).toThrow(SyntaxError);
  expect(()=>render("struct S;",["constructor(){}"])).toThrow(SyntaxError);
  expect(()=>render("struct S;",["f(){}","f(){}"])).toThrow(SyntaxError);
  expect(()=>render("struct S;",["static prototype(){}"])).toThrow(SyntaxError);
  expect(()=>render("enum E { A, B }",["f(){return 1;}"])).toThrow(SyntaxError);
  for(const m of ["f(){}","f(this:Else){}","tag(this:E){}","x(this:E){}","static A(){}"])
    expect(()=>render("enum E { A, B{x:i32} }",[m]),m).toThrow(SyntaxError);
});

test("generated constructors, methods and calls across modules agree in JIT and native AOT",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"rc2ts-data-"));
  try{
    const declarations=[
      render("pub struct Coordinates<T> {pub row:T,pub column:T,pub note:String}"),
      render("pub struct Counter<T> {pub count:i32,pub value:T}",[
        "add(delta:number){this.count+=delta;}","total():number{return this.count}"]),
      render("pub struct Pair<T,U>(pub T,pub U);",["first():T{return this._0}"]),
      render("pub struct Marker;",["static create(){return new Marker()}","enabled(){return true}"]),
      render("pub enum Packet<T> {Empty, First(T), Pair(T,i32), Named{value:T}, Z(), Nil{}}",[],{params:"<T extends number>"}),
      render("pub enum Message<T> {Empty,Pair(T,i32),Named{value:T}}",[
        "static send<T>(value:T):Message<T>{return Message.Named({value})}",
        'read(this:Message<T>,fallback:T):T{if(this.tag==="Empty")return fallback;return this.tag==="Pair"?this._0:this.value;}']),
      render("pub enum Action { Quit, Set(i32), Draw{x:i32,y:i32} }",[
        'size(this:Action){switch(this.tag){case "Quit":return 0;case "Set":return this._0;case "Draw":return this.y;}}']),
      render("pub enum Color {Red, Blue = 12, Yellow}"),
      render("pub enum Bias {Low = -2, All, High = 0x1, Next}",["static next():Bias{return Bias.All;}"]),
    ].join("\n\n");
    const entry=join(dir,"main.ts"),defs=join(dir,"data.ts");
    await Bun.write(defs,declarations);
    await Bun.write(entry,`
import {type Coordinates,Counter,Pair,Marker,Packet,Message,Action,Color,Bias} from "./data";
function inspect(m:Message<number>){return m.read(-1)}
function first(m:Packet<number>){
  switch(m.tag){
    case "Empty":return 0;
    case "First":case "Pair":return m._0;
    case "Named":return m.value;
    case "Z":return 5;
    case "Nil":return 6;
  }
}
function action(a:Action){return a.size()}
const p:Coordinates<number>={row:12,column:23,note:"🦀"};
const c=new Counter({value:"x",count:4});
c.add(7);
const d=new Counter({value:12,count:6});
const t=new Pair<string,number>("x",3);
console.log(p.row,p.column,p.note,c.total(),c.value,d.total(),d.value,t.first(),t._1,Marker.create().enabled());
console.log(first(Packet.Empty),first(Packet.First(1)),first(Packet.Pair(2,3)),first(Packet.Named({value:4})),first(Packet.Z()),first(Packet.Nil({})));
console.log(inspect(Message.Empty),inspect(Message.Pair(2,3)),inspect(Message.send(4)),Message.Pair<string>("x",0).read("a"));
console.log(action(Action.Quit),action(Action.Set(7)),action(Action.Draw({x:1,y:4})));
console.log(Color.Red,Color.Blue,Color.Yellow,Bias.Low,Bias.next(),Bias.High,Bias.Next);
`);
    const checked=Bun.spawnSync([process.execPath,"check","--strict","--moduleDetection=force","--lib=esnext,dom",entry],{cwd:dir});
    expect(checked.exitCode,checked.stdout.toString()+checked.stderr.toString()).toBe(0);
    const file=auditProbe(dir,defs,null);
    expect(file.causes,file.log).toBe(0);
    const {probe,causes,log}=buildProbe(dir,entry,null);
    expect(causes,log).toBe(0);
    for(const args of [[process.execPath,entry],[probe]]){
      const run=Bun.spawnSync(args);
      expect(run.exitCode,run.stderr.toString()).toBe(0);
      expect(run.stdout.toString()).toBe("12 23 🦀 11 x 6 12 x 3 true\n0 1 2 4 5 6\n-1 2 4 x\n0 7 4\n0 12 13 -2 -1 1 2\n");
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
},120000);
