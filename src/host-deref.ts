// Translate a closed set of arbitrary receivers. A tuple struct with
// an immutable Deref to its only field can use the same readonly slot as
// a shared borrow. Box is transparent here: no identity, mutation or Drop
// can be observed. Reject unknown bodies rather than erasing a user deref.
import {integer,width,wordLiteral} from "./host-word-expr";
import {close,functionHeader,outside,parts,type Row} from "./item-syntax";
import {indent} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordScope} from "./record-index";
import {shape} from "./record-repetitions";
import {groupEnd,itemEnd} from "./rust";
import {readDirective,type Directives} from "./use";

function requireProof(value:unknown,label:string):asserts value{
  if(!value)throw SyntaxError("unsupported arbitrary receiver "+label);
}

type Wrapper={boxed:boolean;traits:Set<string>};
const paths=new Map([
  ["Deref","core::ops::deref::Deref"],
  ["CoerceUnsized","core::ops::unsize::CoerceUnsized"],
  ["DispatchFromDyn","core::ops::unsize::DispatchFromDyn"],
  ["Unsize","core::marker::Unsize"],
]);

export function derefProgram(tokens:Row,scope:RecordScope){
  const directives:Directives={modules:[],uses:[]},items:Row[]=[],header:Row=[];
  for(let i=0;i<tokens.length;){
    if(tokens[i].startsWith("//")){header.push(tokens[i++]);continue;}
    const end=itemEnd(tokens,i);
    requireProof(end>i,"item");
    if(tokens[i]==="use")requireProof(readDirective(tokens,i,directives)===end,"import");
    else items.push(tokens.slice(i,end));
    i=end;
  }
  const imports:Row=[];
  for(const u of directives.uses){
    const ext=paths.get(u.local);
    requireProof(ext&&!u.glob&&!u.vis&&!u.extern&&!u.selfImport&&!imports.includes(u.local)&&
      scope.find(u.path)?.external===ext&&scope.find([u.local])?.external===ext,u.local);
    imports.push(u.local);
  }
  requireProof(imports.length===paths.size&&["Box","Sized","assert_eq"].every(n=>scope.prelude(n))&&
    !scope.macro(["assert_eq"]),"prelude");
  const used=new Set([...imports,"Box","Sized","assert_eq","main","Self","v","__proto__","constructor"]);
  function fresh(name:string){
    requireProof(typeName(name)===name&&!used.has(name)&&!integer.test(name),name);
    used.add(name);
    return name;
  }
  const wrappers=new Map<string,Wrapper>(),lines:(()=>string)[]=[];
  let trait="",scalar="",main:Row|undefined;
  const methods=new Map<string,string[]>();
  function layers(row:Row,inner:Row){
    const list:Row=[];
    while(row.length>inner.length){
      requireProof(wrappers.has(row[0])&&row[1]==="<"&&close(row,1)===row.length-1,"receiver type");
      list.push(row[0]);row=row.slice(2,-1);
    }
    requireProof(row.join(" ")===inner.join(" ")&&list.filter(n=>wrappers.get(n)!.boxed).length===1,"unsize boundary");
    return list;
  }
  function applied(list:Row,key:string){
    return list.reduceRight((inner,name)=>name+"<"+inner+">",key);
  }
  for(const row of items){
    if(row[0]==="struct"){
      const record=shape(row,"struct @name<@t:?Sized>(@t);")??shape(row,"struct @name<@t:?Sized>(Box<@t>);");
      requireProof(record&&!trait,"tuple struct");
      const name=fresh(record.name),t=typeName(record.t),boxed=row.includes("Box");
      requireProof(!used.has(t)&&!integer.test(t),t);
      wrappers.set(name,{boxed,traits:new Set()});
      const ty=boxed?"Box<"+t+">":t;
      // Materialize the method table on the object. Named fields retain
      // their types in Bun AOT, where spreading a table can lose the shape.
      lines.push(()=>"type "+name+"<"+t+"> = Deref<"+ty+", "+trait+">;\n"+
        "const "+name+" = <"+t+">(v: "+ty+") => ({ v, "+[...methods.keys()].join(", ")+" });");
    }else if(row[0]==="impl"&&row[1]==="<"){
      const start=close(row,1)+1,kind=row[start],name=row[row.indexOf("for",start)+1];
      const w=wrappers.get(name);
      requireProof(w&&!trait&&!w.traits.has(kind),kind);
      w.traits.add(kind);
      if(kind==="Deref"){
        const deref=shape(row,"impl<@t:?Sized> Deref for @name<@t> { type Target=@t; fn deref(&self)->&@t { &"+
          (w.boxed?"*":"")+"self.0 } }",{name});
        requireProof(deref&&!used.has(deref.t)&&!integer.test(deref.t),"Deref");
      }else{
        requireProof(kind==="CoerceUnsized"||kind==="DispatchFromDyn",kind);
        const bound=w.boxed?"Unsize":kind;
        const proof=shape(row,"impl<@t:@bound<@u>"+(w.boxed?"+?Sized":"")+",@u"+(w.boxed?":?Sized":"")+
          "> @kind<@name<@u>> for @name<@t> {}",{name,kind,bound});
        requireProof(proof,kind);
        const t=typeName(proof.t),u=typeName(proof.u);
        requireProof(t!==u&&![t,u].some(n=>used.has(n)||integer.test(n)),kind);
        const id=fresh((kind==="CoerceUnsized"?(w.boxed?"Unsize":"Coerce"):"Dispatch")+name);
        lines.push(()=>"type "+id+"<"+t+" extends "+bound+"<"+u+">, "+u+"> = "+kind+"<"+name+"<"+u+">, "+name+"<"+t+">>;");
      }
    }else if(row[0]==="trait"||row[0]==="impl"){
      const declaration=row[0]==="trait",open=declaration?2:4;
      requireProof(row[open]==="{"&&groupEnd(row,open)===row.length,"trait body");
      if(declaration){
        requireProof(!trait,"multiple traits");
        trait=fresh(row[1]);fresh("dyn"+trait);
      }else requireProof(trait&&row[1]===trait&&row[2]==="for"&&row[3]===scalar,"non-unique trait implementation");
      const entries:Row=[],seen=new Set<string>();
      for(let i=open+1;i<row.length-1;){
        const f=functionHeader(row,i);
        requireProof(f&&!f.generics.length&&!f.predicates.length&&f.result.length===1&&
          f.params.length===1&&f.params[0][0]==="self"&&f.params[0][1]===":","method");
        const chain=layers(f.params[0].slice(2),["Self"]),id=typeName(f.name);
        scalar||=f.result[0];
        requireProof(scalar===f.result[0]&&integer.test(scalar)&&scope.primitive(scalar)&&!seen.has(id)&&
          (declaration||methods.get(id)?.join(" ")===chain.join(" ")),id);
        seen.add(id);
        const sig=id+"(this: "+applied(chain,"Self")+"): "+scalar;
        if(declaration){
          requireProof(row[f.body]===";",id);
          fresh(id);methods.set(id,chain);entries.push(sig+";");i=f.body+1;
        }else{
          requireProof(row[f.body]==="{",id);
          i=groupEnd(row,f.body);
          requireProof(row.slice(f.body+1,i-1).join(" ")==="* ".repeat(chain.length)+"self","deref depth");
          entries.push("function "+sig+" {\n    return this"+".v".repeat(chain.length)+".i\n}");
        }
      }
      requireProof(entries.length&&seen.size===methods.size,"missing methods");
      if(declaration)lines.push(()=>"interface "+trait+" {\n"+indent(entries.join("\n"))+"\n}");
      else{
        requireProof(!imports.includes(scalar),"multiple implementations");
        // Coercion preserves the concrete payload and the method table.
        // Calls still dispatch through the moved receiver, including this.
        imports.push("Box",scalar,"assert_eq");
        lines.push(()=>"type Self = { i: "+scalar+" };\ntype dyn"+trait+" = Self;\n"+
          entries.join("\n"));
      }
    }else{
      requireProof(!main&&row.slice(0,5).join(" ")==="fn main ( ) {"&&groupEnd(row,4)===row.length,"entry");
      main=row.slice(5,-1);
    }
  }
  requireProof(main&&imports.includes(scalar)&&[...wrappers.values()].every(w=>w.traits.size===3),"incomplete program");
  const locals=new Map<string,Row>(),body:Row=[];
  function literal(row:Row){
    const n=wordLiteral(row);
    requireProof(n&&(n.type||scalar==="i32"),"literal type");
    return width(n,scalar).code;
  }
  function construct(row:Row,chain:Row):string{
    if(!chain.length)return "{ i: "+literal(row)+" }";
    const [name,...rest]=chain;
    requireProof(row[0]===name&&row[1]==="("&&groupEnd(row,1)===row.length,"constructor");
    let payload=row.slice(2,-1);
    const boxed=wrappers.get(name)!.boxed;
    if(boxed){
      requireProof(payload.slice(0,4).join(" ")==="Box :: new ("&&groupEnd(payload,3)===payload.length,"Box");
      payload=payload.slice(4,-1);
    }
    const arg=construct(payload,rest);
    return name+"("+(boxed?"Box.new("+arg+")":arg)+")";
  }
  for(let i=0;i<main.length;){
    if(main[i].startsWith("//")){body.push(main[i++]);continue;}
    const end=outside(main,";",i),row=main.slice(i,end);
    requireProof(end<main.length,"statement");
    if(row[0]==="let"&&row[2]==="="){
      const id=fresh(row[1]),at=outside(row,"as",3);
      const chain=layers(row.slice(at+1),["dyn",trait]);
      locals.set(id,chain);
      body.push("let "+id+" = "+construct(row.slice(3,at),chain)+" as "+applied(chain,"dyn"+trait)+";");
    }else{
      requireProof(row.slice(0,3).join(" ")==="assert_eq ! ("&&groupEnd(row,2)===row.length,"assertion");
      const args=parts(row.slice(3,-1)),call=args.length===2&&shape(args[0],"@key.@method()");
      requireProof(call&&locals.has(call.key)&&methods.get(call.method)?.join(" ")===locals.get(call.key)!.join(" "),"method call");
      locals.delete(call.key); // The receiver was moved.
      body.push("assert_eq("+call.key+"."+call.method+"(), "+literal(args[1])+");");
    }
    i=end+1;
  }
  header.push('import { '+imports.join(", ")+' } from "@rc2ts/host";');
  return [header.join("\n"),...lines.map(render=>render()),"function main() {\n"+indent(body.join("\n"))+"\n}","main();"].join("\n\n")+"\n";
}
