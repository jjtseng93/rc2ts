// Mutable enum assignment through a borrowed cell. Matching only reads the
// old payload. In particular an equal replacement must not replace it.
import {basename} from "node:path";
import {implementationItems} from "./associated-impl-syntax";
import {idMap} from "./default-maps";
import {distinct} from "./expansion-bridge";
import {InputContracts} from "./input-contracts";
import {parameters,sameBinding} from "./input-shapes";
import {attributeComment} from "./item-attributes";
import {parts,type Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {sequenceDerives} from "./record-sequences";
import {recordFields,typeName,variants} from "./record-fields";
import {requireShape,shape,type Capture} from "./record-repetitions";
import {need} from "./traversal-model";
import type {ResolveUse} from "./use";

function constructors(m:Capture,ty:Row){
  return [
    "export type Vec<T> = Array<T>;",
    "export type u32 = number;",
    "export namespace ty {",...ty,"}",
    "export type Enum<V, P = never> = { [K in keyof V]: { readonly kind: K, readonly value: K extends P ? V[K] : V[K] extends [] ? null : V[K] } }[keyof V];",
    "export interface PartialEq { eq(other: this): boolean; }",
    "export class Cell<V extends { "+m.one+": unknown }> {",
    "    constructor(public x: Enum<V, \""+m.one+"\">) {}",
    "    is(kind: keyof V | Enum<V, \""+m.one+"\">) { return this.x.kind === (typeof kind === \"object\" ? kind.kind : kind); }",
    '    get '+m.old+'(): V["'+m.one+'"] {',
    '        if (!this.is("'+m.one+'")) throw Error("inactive payload");',
    '        return this.x.value as V["'+m.one+'"];',
    "    }",
    "}",
    "export const "+m.set+" = {",
    '    '+m.empty+': { kind: "'+m.empty+'" as const, value: null },',
    '    '+m.one+'<T>(value: T) { return { kind: "'+m.one+'" as const, value }; },',
    '    '+m.many+': { kind: "'+m.many+'" as const, value: null },',
    "};",""
  ].join("\n");
}

export function enumCells(tokens:Row,resolve:ResolveUse){
  if(!resolve.recordIndex||!["enum","struct","match","impl","PartialEq","==","return","self"].every(t=>tokens.includes(t)))return;
  const plan=implementationItems(tokens,["enum","impl","struct"]);
  if(!plan||plan.items.filter(i=>i.kind==="impl").length!==1)return;
  const imp=plan.items.find(i=>i.kind==="impl")!,m:Capture=Object.create(null);
  if(!shape(imp.d.row,`impl<@t:PartialEq> @set<@t>{
    pub fn @insert(&mut self,@value:@t){
      *self=match self {
        @set::@empty=>@set::@one(@value),
        @set::@one(@old) if *@old==@value=>return,
        _=>@set::@many,
      };
    }
  }`,m))return;
  const ctx=resolve.recordIndex(),scope=ctx.scope,module=basename(scope.file,".rs");
  const {notes,items,groups}=plan;
  const host=new InputContracts(ctx),used=new Set<string>(),imports:Row=[],ty:Row=[];
  const ids=new Map<string,number>(),derives=new Set<string>();
  need(scope.prelude("PartialEq")&&scope.prelude("Vec")&&scope.primitive("u32"),"enum inputs");
  for(const group of groups){
    const names:Row=[];
    let from="";
    for(const u of group){
      const n=typeName(u.local);
      need(!u.glob&&!u.selfImport&&u.path.at(-1)===n,"direct enum import");
      if(u.path.join("::")==="crate::ty")continue;
      if(u.path[0]==="rustc_macros"&&u.path.length===2){
        need(["StableHash","Decodable","Encodable","TyDecodable","TyEncodable"].includes(n),"unsupported enum derive");
        if(n==="Decodable"||n==="Encodable"){
          const b=scope.macro([n])??scope.find([n]);
          need(b?.name===n&&b.owner.id==="rustc_macros","compiler codec "+n);
          signature(b.owner,"decl_derive!(["+n+"]=>serialize::"+n.toLowerCase()+"_derive)");
          derives.add(n);
        }else sequenceDerives(scope,[["derive","(",n,")"]],derives);
        continue;
      }
      const b=scope.find(u.path);
      need(b&&b.name===n&&sameBinding(scope.find([n]),b),"enum payload input "+n);
      const path=b.owner.id==="rustc_span::def_id"?["rustc_span","def_id",n]:u.path;
      let arity=0;
      if(b.kind==="type"&&b.owner.id==="rustc_span::def_id"){
        const key=group.find(g=>g.local+"Map"===n)?.local;
        need(key,"ID map key");
        idMap(b.owner,key,n);
        arity=1;
        ctx.contractType(b,'declare const brand: unique symbol;\nexport type '+n+'<V> = { readonly [brand]: V };\n');
      }else{
        need(b.kind==="struct","expected a record or index");
        if(!b.indexType){
          const d=b.owner.source().items.get(n);
          need(d,"input record");
          const line=d.row.slice(d.start+2);
          if(line[0]==="<"){
            const names:Capture={};
            requireShape(line.slice(0,5),"<@k,@v>",names);
            arity=2;
          }
        }
        host.observe({name:n,binding:b,args:[]},parameters([]));
      }
      const spec=ctx.contractExport(path,b);
      need(!from||from===spec,"mixed input group");
      from=spec;names.push(n);ids.set(n,arity);
    }
    if(names.length===1&&!ids.get(names[0])&&!scope.find(names)?.indexType)
      imports.push('type '+names[0]+' = import("'+from+'").'+names[0]);
    else if(names.length)imports.push('import '+(names.every(n=>ids.get(n)===2)?"":"type ")+'{ '+names.join(", ")+' } from "'+from+'"');
  }
  const external=[...ids.keys()];
  function field(row:Row):string {
    const [n,open,member]=row;
    if(open==="::"&&n==="ty"){
      const b=scope.find([n,member]);
      need(b?.owner.local&&b.name===member&&(b.indexType&&row.length===3||
        b.kind==="type"&&shape(row.slice(3),"<'tcx>")&&shape(b.owner.source().items.get(member)?.row??[],"pub type "+member+"<'tcx>=ir::"+member+"<TyCtxt<'tcx>>;")),"ty input "+member);
      host.observe({name:member,binding:b,args:[]},parameters([]));
      const code='    export type '+member+' = import("type:'+b.owner.id+'::'+member+'::@input").'+member+(b.indexType?"":'<"tcx">')+';';
      if(!ty.includes(code))ty.push(code);
      return n+"."+member;
    }
    if(n==="("&&row.at(-1)===")")return "["+parts(row.slice(1,-1)).map(field).join(", ")+"]";
    if(n==="u32"&&row.length===1)return n;
    const count=n==="Vec"?1:ids.get(n);
    need(count!==undefined,"missing payload type "+n);
    used.add(n);
    if(!count&&row.length===1)return n;
    need(open==="<"&&row.at(-1)===">","record argument");
    const args=parts(row.slice(2,-1));
    need(args.length===count,"record arity");
    return n+"<"+args.map(field).join(", ")+">";
  }
  const code:Row=[],locals:Row=[];
  let mutable=false;
  for(const {kind,d,at} of items){
    code.push(...notes(at+1));
    if(kind==="impl"){
      code.push("export function "+m.insert+"<"+m.t+" extends PartialEq>(self: "+m.set+"<"+m.t+">, "+m.value+": "+m.t+") {",
        "    if (self.is("+m.set+"."+m.empty+")) self.x = "+m.set+"."+m.one+"("+m.value+")",
        '    else if (self.is("'+m.one+'") && self.'+m.old+".eq("+m.value+")) return",
        "    else self.x = "+m.set+"."+m.many,"}","");
      continue;
    }
    need(d.vis==="pub","public record");
    for(const a of d.attrs){
      need(a[0]==="derive"&&a[1]==="("&&parts(a.slice(2,-1)).every(p=>p.length===1&&
        (derives.has(p[0])||["Copy","Clone","PartialEq","Hash","Eq","Debug","Default"].includes(p[0])&&scope.prelude(p[0]))),"enum derives");
      code.push(attributeComment(["#","[",...a,"]"]));
    }
    const n=typeName(d.row[d.start+1]),row=d.row.slice(d.start),body=row.slice(row.indexOf("{")+1,-1);
    locals.push(n);
    if(n===m.set){
      requireShape(row,"enum @set<@t>{@empty,@one(@t),@many,}",m);
      mutable=true;
      code.push("export type "+n+"<"+m.t+"> = Cell<{ "+m.empty+": [], "+m.one+": "+m.t+", "+m.many+": [] }>","");
    }else if(kind==="enum"){
      need(row[2]==="{","plain enum");
      code.push("export type "+n+" = Enum<{");
      for(const v of variants(body).values()){
        need(!v.fields&&(!v.tuple||v.tuple.length),"unit or tuple");
        const types=v.tuple?.map(field)??[];
        code.push("    "+typeName(v.name)+": "+(types.length===1?types[0]:"["+types.join(", ")+"]")+",");
      }
      code.push("}>","");
      ids.set(n,0);
    }else{
      need(shape(row.slice(0,6),"struct "+n+"<'tcx>")&&row[6]==="{","record lifetime");
      code.push("export type "+n+" = {");
      let i=at+d.start+7;
      for(const [k,v] of recordFields(body)){
        need(v.vis==="pub"&&!v.initial,"public field");
        code.push(...notes(i+1).map(x=>"    "+x),"    "+k+": "+field(v.type)+",");
        i+=4+v.type.length;
      }
      code.push("}","");
    }
  }
  distinct([...locals,m.insert,m.t,m.value,"Enum","Cell","PartialEq","Vec","ty","u32",...external]);
  need(external.every(n=>used.has(n)),"unused enum input");
  distinct([m.empty,m.one,m.many]);
  distinct([m.old,"x","is","constructor"]);
  need(mutable&&ty.length&&groups.flat().some(u=>u.local==="ty"),"enum cell model");
  host.publish();
  ctx.provide(scope,"api",constructors(m,ty));
  if(code.at(-1)==="")code.pop();
  return [...imports,'import { Enum, PartialEq, Cell, '+m.set+', Vec, u32, ty } from "./'+module+'.api"',"",...code,...notes(Infinity),""].join("\n");
}
