// Standalone #[test] functions can use actual translated factories through
// their module names. Prove the source, emitted signature, record layout
// and every projection before writing a shared namespace import.
import {hasStaticMethod} from "./associated-functions";
import {functionHeader,parts,type Row} from "./item-syntax";
import {decimalLiteral,standard} from "./numeric-parse";
import {members,method} from "./receiver-types";
import {indent,RecordCode,stringToken} from "./record-code";
import {recordDeref} from "./record-deref";
import {memberName,pathAt,structure,typeName} from "./record-fields";
import type {RecordBinding,RecordIndex,RecordScope} from "./record-index";
import {recordFamily} from "./record-modules";
import {shape} from "./record-repetitions";
import {derives,underlying,type Definition} from "./record-schema";
import {groupEnd} from "./rust";
import type {Suite} from "./test-module";
import type {Use} from "./use";

function need(cond:unknown,what:string):asserts cond{
  if(!cond)throw SyntaxError("unverified record test "+what);
}
function parsed(ctx:RecordIndex,b:RecordBinding,id:string,ctor:string){
  const {name,owner}=b,d=owner.source().items.get(name),fields=d&&structure(d);
  need(d&&fields?.size&&d.attrs.some(a=>a[0]==="derive"&&a.includes("PartialEq"))&&
    owner.prelude("PartialEq")&&ctx.scope.prelude("Ok")&&ctx.scope.prelude("FromStr"),name);
  const impls=owner.source().implementations.map(d=>d.row.slice(d.start));
  const from=impls.filter(r=>r[2]==="for"&&r[3]===name&&r[4]==="{"&&
    standard(owner,r[1],/^(?:std|core)::str::(?:traits::)?FromStr$/));
  const methods=impls.filter(r=>r[1]===name&&r[2]==="{").flatMap(r=>[...members(r,2)])
    .filter(r=>r.row[r.start+1]===ctor);
  const fn=methods.length===1&&method(methods[0]);
  need(from.length===1&&fn&&fn.body&&!fn.receiver&&!fn.generics.length&&!fn.predicates.length&&
    fn.result.join(" ")==="Self"&&ctx.scope.accessible(owner,fn.decl.vis),ctor);
  for(const f of fields.values())
    need(!f.initial&&f.vis==="pub"&&f.type.length===1&&/^u(8|16|32)$/.test(f.type[0])&&owner.primitive(f.type[0]),f.name);
  for(const {type} of fn.params)
    need(type.length===1&&/^u(8|16|32)$/.test(type[0])&&owner.primitive(type[0]),"parameter");
  const emitted=ctx.load(owner);
  need(emitted&&ctx.testExport(owner,name,"export class "+name+" {")&&
    hasStaticMethod(emitted,name,ctor,fn.params.length)&&hasStaticMethod(emitted,name,"from_str",1),name);
  const eq=[...fields.keys()].map(f=>"a."+f+" === b."+f).join(" && ");
  return {id,ctor,types:fn.params.map(p=>p.type[0]),
    compare:"function eq(a: "+id+", b: "+id+") {\n    return "+eq+";\n}"};
}

type Plan={uses:Use[];tests:Suite[];header:Row;footer:Row};
export function recordTests(ctx:RecordIndex,plan:Plan,names:Set<string>,compat:string){
  const {scope}=ctx,bindings=new Map<string,RecordBinding>(),used=new Set<string>();
  const modules=new Map<string,RecordScope>(),helpers=new Set<string>();
  for(const id of ["assert_eq_ok","Ok","Bun","eq"]){
    need(!names.has(id),id);names.add(id);
  }
  for(const u of plan.uses){
    const local=typeName(u.local),b=scope.find(u.path),v=scope.find([local]);
    need(!u.glob&&!u.vis&&!u.extern&&b&&(b.kind==="mod"||b.owner.local)&&v?.name===b.name&&v.owner===b.owner&&
      local===u.local&&!names.has(local),local);
    names.add(local);bindings.set(local,b);
  }
  function imported(id:string,kind:string){
    const b=bindings.get(id);
    need(b?.kind===kind,id);used.add(id);return b;
  }
  let family:ReturnType<typeof recordFamily>|undefined,root:Definition|undefined;
  const members=new Set<string>();
  let parser:ReturnType<typeof parsed>|undefined;
  function factory(item:Row){
    const call=shape(item,"@id::@key()");
    need(call,"factory");
    const {id,key}=call,mod=imported(id,"mod"),fn=scope.find([id,key]);
    need(fn?.owner.local&&fn.kind==="fn"&&fn.name===key&&mod.owner.child(mod.name)===fn.owner,key);
    const d=fn.owner.source().items.get(key),header=d&&functionHeader(d.row,d.start);
    need(header&&!header.generics.length&&!header.predicates.length&&!header.params.length&&
      header.result.length===1&&ctx.testExport(fn.owner,key,"export function "+key+"(): "+header.result[0]+" {"),key);
    const result=fn.owner.find(header.result);
    need(result?.kind==="struct"&&result.owner.local,"factory result");
    family??=recordFamily(ctx,result);
    root??=family.schema.modules.get(result.owner)?.get(result.name);
    need(root?.fields&&root.owner===result.owner&&root.name===result.name&&family.groups.has(root.owner),"array element");
    modules.set(id,fn.owner);
    return id+"."+key+"()";
  }
  function compare(id:string,args:Row[]){
    const [lhs,rhs]=args;
    need(args.length===2&&lhs.length===3&&lhs[0]===id&&lhs[1]==="."&&root&&family,"field assertion");
    const key=lhs[2],deref=!root.fields?.has(key)&&recordDeref(family.schema,root);
    const owner=deref?underlying(deref.field.ref).def:root,field=owner?.fields?.get(key);
    need(owner&&field&&scope.accessible(owner.owner,field.vis),"field "+key);
    const value=id+"."+(deref?deref.field.name+".":"")+key,ty=underlying(field.ref);
    helpers.add("assert_eq");
    if(rhs.length===3&&rhs[1]==="::"){
      const b=imported(rhs[0],"enum"),tag=scope.variant([rhs[0],rhs[2]]),def=ty.def;
      need(def&&def.owner===root.owner&&b.owner===def.owner&&b.name===def.name&&def.name===rhs[0]&&
        tag?.owner===def.owner&&tag.name===def.name&&tag.variant===rhs[2]&&
        def.choices?.get(rhs[2])?.args.length===0&&derives(def,"PartialEq"),"enum");
      members.add(def.name);
      return "assert_eq("+value+", "+def.name+"."+typeName(rhs[2])+");";
    }
    const {path,end}=pathAt(rhs),m=scope.macro(path);
    need(rhs[end]==="!"&&rhs[end+1]==="["&&groupEnd(rhs,end+1)===rhs.length&&
      m?.owner===root.owner&&m.name===path.at(-1)&&family.schema.sliceMacros.get(m.owner)?.has(m.name)&&
      ty.name==="Cow"&&ty.args[0].name==="[]","borrowed slice macro");
    const elem=underlying(ty.args[0].args[0]),input=rhs.slice(end+2,-1);
    need(elem.name==="Cow"&&underlying(elem.args[0]).name==="str"&&
      parts(input,true).every(p=>p.length===1&&stringToken(p[0])!==undefined),"string array");
    const code=new RecordCode(family.schema,scope,ctx.env).macro(path,input,field.ref);
    need(!names.has(m.name),m.name);members.add(m.name);
    return "assert_eq(Bun.deepEquals("+value+", "+code.code+"), true);";
  }
  function loop(row:Row,lists:Set<string>){
    const borrowed=row[3]==="&",key=row[3+Number(borrowed)],open=4+Number(borrowed),id=typeName(row[1]);
    need(row[0]==="for"&&row[2]==="in"&&row[open]==="{"&&groupEnd(row,open)===row.length&&
      lists.has(key)&&!names.has(id)&&!lists.has(id),"loop");
    if(!borrowed)lists.delete(key);
    const lines:Row=[];
    for(let i=open+1;i<row.length-1;){
      if(row[i].startsWith("//")){lines.push(row[i++]);continue;}
      need(row[i]==="assert_eq"&&row[i+1]==="!"&&row[i+2]==="(","loop statement");
      const end=groupEnd(row,i+2);
      need(row[end]===";","assertion terminator");
      lines.push(compare(id,parts(row.slice(i+3,end-1),true)));i=end+1;
    }
    return "for (const "+id+" of "+key+") {\n"+indent(lines.join("\n"))+"\n}";
  }
  function parseAssertion(args:Row[]){
    const [lhs,rhs]=args,text=stringToken(lhs[0]);
    need(args.length===2&&text!==undefined&&lhs.slice(1).join(" ")===". parse ( )"&&
      rhs.slice(0,2).join(" ")==="Ok ("&&rhs[3]==="::"&&rhs[5]==="("&&
      groupEnd(rhs,1)===rhs.length&&groupEnd(rhs,5)===rhs.length-1,"parse assertion");
    const id=rhs[2],ctor=memberName(rhs[4]),b=imported(id,"struct");
    need(ctor===rhs[4],ctor);
    parser??=parsed(ctx,b,id,ctor);
    const values=parts(rhs.slice(6,-2));
    need(id===parser.id&&ctor===parser.ctor&&values.length===parser.types.length,"constructor");
    const types=parser.types,params=values.map((v,i)=>decimalLiteral(v,types[i]));
    helpers.add("Ok");helpers.add("assert_eq_ok");
    return "assert_eq_ok("+id+".from_str("+JSON.stringify(text)+"), Ok("+id+"."+ctor+"("+params.join(", ")+")), eq);";
  }
  const tests=plan.tests.map(test=>{
    const lists=new Set<string>(),body:Row=[];
    for(const a of test.checks){
      body.push(...a.comments);
      const [row]=a.args;
      if(a.binding){
        const id=typeName(a.binding);
        need(!names.has(id)&&!lists.has(id)&&row[0]==="["&&groupEnd(row,0)===row.length,"array");
        const entries=parts(row.slice(1,-1),true).map(item=>{
          const comments=item.filter(t=>t.startsWith("//"));
          return [...comments,factory(item.filter(t=>!t.startsWith("//")))].join("\n");
        });
        need(entries.length,"empty array");lists.add(id);
        body.push("let "+id+" = [\n"+indent(entries.join(",\n")+",")+"\n];");
      }else if(a.name==="for")body.push(loop(row,lists));
      else{need(a.name==="assert_eq","assertion");body.push(parseAssertion(a.args));}
    }
    return [...test.comments,"export function "+test.name+"() {",indent([...body,...test.footer].join("\n")),"}"].join("\n");
  });
  need(used.size===bindings.size,"unused imports");
  const lines=[...plan.header];
  if(parser){
    const b=bindings.get(parser.id)!;
    lines.push("import { "+b.name+(parser.id===b.name?"":" as "+parser.id)+" } from "+JSON.stringify(ctx.relative(b.owner))+";");
  }
  if(root&&family){
    const order=plan.uses.map(u=>u.local).filter(id=>modules.has(id));
    const group=family.groups.get(root.owner)!;
    const aliases=order.map(id=>"export * as "+id+" from "+JSON.stringify(ctx.link(modules.get(id)!))+";");
    ctx.provide(scope,"imports",aliases.join("\n")+"\n");
    for(const s of family.full.keys())ctx.link(s);
    for(const g of family.groups.values())ctx.provide(g.scope,g.key,g.ts,undefined,!!g.directory);
    lines.push("import { "+order.join(", ")+" } from "+JSON.stringify(ctx.relative(scope,"imports"))+";");
    if(members.size)lines.push("import { "+[...members].join(", ")+" } from "+JSON.stringify(ctx.relative(root.owner,group.key,!!group.directory))+";");
  }
  if(helpers.size)lines.push("import { "+[...helpers].join(", ")+" } from "+JSON.stringify(compat)+";");
  const run=indent(plan.tests.map(t=>t.name+"();").join("\n"));
  return [...lines,"",tests.join("\n\n"),...plan.footer,"","if (import.meta.main) {",run,"}",...(parser?["",parser.compare]:[]),""].join("\n");
}
