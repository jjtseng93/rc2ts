// A borrowed or-pattern must bind the same value on both paths. Inspect
// the configured enum before exposing a property to the callback.
import {type Context} from "./trait-control";
import {type RecordBinding,type RecordScope} from "./record-index";
import {outside,parts,parametersAt,type Row} from "./item-syntax";
import {shape} from "./record-repetitions";
import {groupEnd} from "./rust";
import {typeName,recordFields,variants,pathAt} from "./record-fields";
import {recordInitializer} from "./record-syntax";
import {decl,members,method} from "./receiver-types";
import {thinVector} from "./trait-constants";
import {readDirective,type Directives} from "./use";
import {indent,stringToken} from "./record-code";

function need(value:unknown,reason:string):asserts value{
  if(!value)throw SyntaxError("invalid conditional binding: "+reason);
}
function fields(b:RecordBinding){
  const {row,start}=decl(b);
  const open=parametersAt(row,start+2).end;
  need(b.kind==="struct"&&row[open]==="{",b.name);
  return recordFields(row.slice(open+1,-1),a=>a[0]==="stable_hash");
}
function alternatives(b:RecordBinding){
  const {row,start}=decl(b);
  const open=parametersAt(row,start+2).end;
  need(b.kind==="enum"&&row[open]==="{",b.name);
  return variants(row.slice(open+1,-1));
}
function imports(scope:RecordScope,name:string){
  return scope.source().uses.flatMap(row=>{
    const d:Directives={uses:[],modules:[]};
    if(readDirective(row,0,d)!==row.length)return [];
    return d.uses.filter(u=>!u.glob&&u.local===name).map(u=>u.path);
  });
}
function operation(scope:RecordScope,b:RecordBinding,name:string){
  const list=b.owner.source().implementations.flatMap(d=>{
    const row=d.row.slice(d.start),open=row.indexOf("{");
    if(!row.includes(name)||row.slice(0,open).includes("for")||row[parametersAt(row,1).end]!==b.name)return [];
    return [...members(row,open)].filter(item=>item.row[item.start+1]===name);
  });
  const fn=list.length===1&&method(list[0]);
  need(fn&&fn.body&&fn.receiver==="shared"&&!fn.generics.length&&!fn.predicates.length&&scope.accessible(b.owner,fn.decl.vis),name);
  return fn;
}

function sharedContext(base:RecordBinding){
  const impls=base.owner.source().implementations.map(d=>d.row.slice(d.start));
  const deref=impls.find(r=>r.includes("Deref")&&r[r.indexOf("for")+1]===base.name);
  const header=deref&&shape(deref.slice(deref.indexOf("{")),"{ type Target=@target<'@a,'@b>; fn deref(&self)->&Self::Target { &self.@key } }");
  const owner=base.owner,shared=header&&owner.find([header.target]);
  need(imports(owner,"Deref").some(p=>["std::ops::Deref","core::ops::Deref"].includes(p.join("::"))),"standard deref");
  need(shared&&shared.owner===owner&&fields(base).get(header.key)?.type[0]===shared.name,"shared context");
  return {owner,shared};
}

// Derived diagnostics and primary/secondary spans are independent of
// the enclosing condition. A callback can use the same checked call.
function spanDiagnostic(ctx:Context,cx:string,block:Row,shared:RecordBinding,own:boolean){
  const {v,locals}=ctx,{scope}=v.ctx,owner=shared.owner,props=fields(shared);
  const spec=v.ctx.relative(scope,"diagnostics");
  need(block[0]===cx&&block[1]==="."&&block[3]==="("&&groupEnd(block,3)===block.length-1&&block.at(-1)===";","diagnostic call");
  const fn=operation(scope,shared,block[2]);
  need(fn.params.length===1&&shape(fn.params[0].type,"impl for<'@life> Diagnostic<'@life>")&&
    owner.find(["Diagnostic"])?.owner.id.split("::")[0]==="rustc_errors","diagnostic method");
  const name=typeName(block[4]),diag=scope.find([name]);
  need(diag?.kind==="struct"&&diag.name===name&&block[5]==="{"&&groupEnd(block,5)===block.length-2,"diagnostic");
  need(diag.owner.local&&imports(diag.owner,"Diagnostic").some(p=>p.join("::")==="rustc_macros::Diagnostic"),"diagnostic macro");
  const d=decl(diag),message=d.attrs.find(a=>a[0]==="diag");
  const text=message?.length===4&&stringToken(message[2]);
  need(typeof text==="string"&&!/[{}]/.test(text)&&d.attrs.length===2&&d.attrs.some(a=>a.join("")==="derive(Diagnostic)"),"diagnostic derive");
  const labels:string[]=[],membersOf=recordFields(d.row.slice(d.start+3,-1),a=>["primary_span","label"].includes(a[0]));
  let primary="";
  for(const part of parts(d.row.slice(d.start+3,-1))){
    need(part[0]==="#"&&part[1]==="["&&part.filter(t=>t==="#").length===1,"single span attribute");
    const key=part[part.indexOf(":")-1],meta=part.slice(2,groupEnd(part,1)-1);
    if(meta.join("")==="primary_span"&&!primary)primary=key;
    else{
      const label=meta.length===4&&meta[0]==="label"&&stringToken(meta[2]);
      need(typeof label==="string"&&!/[{}]/.test(label),"diagnostic label");
      labels.push(key+": "+JSON.stringify(label));
    }
  }
  const value=recordInitializer(block.slice(6,-3),membersOf.keys());
  need(primary&&!value.base&&membersOf.size===1+labels.length,"diagnostic fields");
  const span=owner.find(["Span"]);
  need(span&&span.owner===diag.owner.find(["Span"])?.owner,"span identity");
  const spanImport=v.imports.get("Span");
  need(spanImport?.owner===span.owner&&spanImport.id===span.name,"span input");
  const specSpan="import("+JSON.stringify(spanImport.spec)+").Span";
  const extra:string[]=[],fieldsTS:string[]=[];
  for(const {key,value:r,shorthand} of value.fields){
    const f=membersOf.get(key)!;
    need(f.type.join("")==="Span"&&scope.accessible(diag.owner,f.vis),"diagnostic field");
    if(r.length===1){
      const t=locals.get(r[0]);
      need(t?.binding?.owner===span.owner&&t.binding.name===span.name&&!t.borrow&&!ctx.aliases.has(r[0]),"span argument");
    }else if(own){
      const value=ctx.value(r);
      need(!value.type.borrow&&value.type.binding?.owner===span.owner&&value.type.binding.name===span.name&&
        r.length===3&&r[0]===cx&&r[1]==="."&&value.text===r.join(""),"span argument");
    }else{
      const property=props.get(r[2]);
      need(r.length===3&&r[0]===cx&&r[1]==="."&&property?.type.join("")==="Span"&&scope.accessible(owner,property.vis),"span property");
      extra.push("readonly "+r[2]+": "+specSpan+";");
    }
    fieldsTS.push(shorthand?key:key+": "+r.join(""));
  }
  const keys=[...membersOf.keys()].map(k=>k+": T").join("; ");
  need(!locals.has(name)&&!v.imports.has(name),"imported diagnostic");
  v.imports.set(name,{owner:diag.owner,id:diag.name,spec,value:true});
  v.ctx.provide(scope,"diagnostics","export function "+name+"<T>(fields: { "+keys+" }) {\n"+
    indent("return { fields, message: "+JSON.stringify(text)+", primary: "+JSON.stringify(primary)+", labels: { "+labels.join(", ")+" } } as const;")+"\n}\n");
  return {fn,name,fieldsTS,specSpan,extra};
}
export function spanEffect(ctx:Context,r:Row){
  const cx=r[0],base=ctx.locals.get(cx),b=base?.binding;
  need(b&&base.borrow==="mut"&&!ctx.aliases.has(cx),"borrowed context");
  const {shared}=sharedContext(b);
  const {fn,name,fieldsTS,specSpan,extra}=spanDiagnostic(ctx,cx,[...r,";"],shared,true);
  const spec=ctx.v.ctx.relative(ctx.v.ctx.scope,"diagnostics");
  extra.push(fn.name+"(diag: ReturnType<typeof import("+JSON.stringify(spec)+")."+name+"<"+specSpan+">>): void;");
  ctx.v.inputs.requirements(b,extra);
  return cx+"."+fn.name+"("+name+"({ "+fieldsTS.join(", ")+" }));";
}

export function guard(ctx:Context,row:Row,start:number,lines:Row){
  const {v,locals}=ctx,{scope}=v.ctx;
  const eq=outside(row,"=",start+2),or=outside(row,"|",start+2),next=outside(row,"&&",eq+1),last=outside(row,"&&",next+1);
  const open=outside(row,"{",last+1),end=groupEnd(row,open);
  need(start===0&&end===row.length&&or<eq&&next<last&&last<open,"or-pattern");
  const input=shape(row.slice(eq+1,next),"@cx.@field");
  const receiver=input&&locals.get(input.cx),base=receiver&&receiver.binding;
  need(input&&base&&receiver.borrow==="mut"&&!ctx.aliases.has(input.cx),"context");
  const {shared,owner}=sharedContext(base);
  const props=fields(shared),attribute=props.get(input.field);
  need(attribute&&scope.accessible(owner,attribute.vis),"target field");
  const root=owner.find([attribute.type[0]]);
  need(root&&root.owner.local,"target enum");
  const alts=alternatives(root),payloads=new Map<string,string>();
  const spec=v.ctx.relative(scope,"diagnostics");
  function use(name:string,b:RecordBinding,spec:string){
    need(!locals.has(name)&&!v.imports.has(name),"unique imported value");
    v.imports.set(name,{owner:b.owner,id:b.name,spec,value:true});
  }
  function tags(name:string,b:RecordBinding,keys:Iterable<string>){
    const paths=imports(scope,name);
    const path=paths[0],actual=path&&scope.find(path);
    need(name===b.name&&paths.length===1&&path.at(-1)===name&&path[0]===b.owner.id.split("::")[0]&&
      actual?.owner===b.owner&&actual.name===name,"tag identity");
    const ts="export const "+name+" = { "+[...keys].map(key=>key+": "+JSON.stringify(key)).join(", ")+" } as const;\n";
    use(name,b,v.ctx.provide(b.owner,b.name+".tags",ts,path.join("::")));
  }
  const target="$target";
  let local="",data:RecordBinding|undefined,source="",chain="";
  for(const pattern of [row.slice(start+2,or),row.slice(or+1,eq)]){
    const p=pathAt(pattern),ref=scope.variant(p.path);
    need(p.path.length===2&&ref?.owner===root.owner&&ref.name===root.name&&!payloads.has(ref.variant)&&
      (!source||source===p.path[0])&&pattern[p.end]==="("&&groupEnd(pattern,p.end)===pattern.length,"target variant");
    source=p.path[0];
    const tuple=alts.get(ref.variant)?.tuple,args=parts(pattern.slice(p.end+1,-1));
    need(tuple&&args.length===tuple.length&&args.filter(a=>a.join("")!=="_").length===1,"single payload");
    const at=args.findIndex(a=>a[0]!=="_"),field=tuple[at],arg=args[at];
    need(shape(field,"&'@life @name"),"borrowed target data");
    const b=root.owner.find([field.at(-1)!]);
    need(b&&b.owner.local,"target payload");
    let id=typeName(arg[0]),project="",binding:RecordBinding|undefined=b;
    if(arg.length>1){
      const inner=pathAt(arg),actual=scope.find(inner.path);
      const sub=shape(arg.slice(inner.end),"{ @id, .. }");
      need(sub&&actual?.owner===b.owner&&actual.name===b.name,"nested pattern");
      const property=fields(b).get(sub.id);
      need(property&&property.type.length===1&&scope.accessible(b.owner,property.vis),"nested field");
      id=typeName(sub.id);
      project="."+id;
      binding=b.owner.find(property.type);
    }
    need(!scope.find([id])&&!locals.has(id)&&binding?.kind==="enum"&&(!local||local===id)&&
      (!data||data.owner===binding.owner&&data.name===binding.name),"consistent payload binding");
    local=id;data=binding;
    payloads.set(ref.variant,"readonly v"+at+": "+(project?"{ readonly "+id+": $data }":"$data"));
    // A tag discriminates Rust variants. The matching native slot check
    // also narrows heterogeneous record layouts in Bun AOT.
    chain+=target+".tag === "+source+"."+ref.variant+" && "+JSON.stringify("v"+at)+" in "+target+" ? "+target+".v"+at+project+" : ";
  }
  need(data&&source,"missing binding");
  tags(source,root,alts.keys());
  const pattern=shape(row.slice(next+1,last),"let @kind::@variant { @list, .. } = @id",{id:local});
  need(pattern,"enum record");
  const ref=scope.variant([pattern.kind,pattern.variant]);
  need(ref?.owner===data.owner&&ref.name===data.name&&ref.variant===pattern.variant,"data variant");
  const choices=alternatives(data),field=choices.get(ref.variant)?.fields?.get(pattern.list);
  need(field&&shape(field.type,"@collection<@entry>")&&thinVector(data.owner.find([field.type[0]])),"list field");
  const entry=data.owner.find([field.type[2]]);
  const when=shape(row.slice(last+1,open),"@list.iter().any(|@arg| @arg.@method().is_some())",{list:pattern.list});
  need(when&&entry?.kind==="struct"&&scope.prelude("Iterator")&&!locals.has(when.arg)&&!locals.has(pattern.list)&&!scope.find([pattern.list])&&
    local!==pattern.list&&local!==when.arg&&pattern.list!==when.arg,"iterator condition");
  tags(pattern.kind,data,choices.keys());
  const predicate=operation(scope,entry,when.method);
  need(!predicate.params.length&&shape(predicate.result,"Option<&@value>")&&entry.owner.prelude("Option")&&
    entry.owner.find([predicate.result[3]])?.kind==="struct","optional field");
  const block=row.slice(open+1,end-1);
  const {name,fn,fieldsTS,specSpan,extra}=spanDiagnostic(ctx,input.cx,block,shared,false);
  const union=(keys:Iterable<string>,members:Map<string,string>)=>[...keys].map(k=>"{ readonly tag: "+JSON.stringify(k)+
    (members.has(k)?"; "+members.get(k):"")+" }").join(" | ");
  // Expose the exact optional borrow contract. Only null represents None.
  const item="{ "+when.method+"(): object | null }";
  const dataType=union(choices.keys(),new Map([[ref.variant,'readonly '+when.list+': import("@rc2ts/collections").ThinVec<'+item+'>']]));
  extra.push("readonly "+input.field+": "+union(alts.keys(),payloads).replaceAll("$data","("+dataType+")")+";");
  extra.push(fn.name+"(diag: ReturnType<typeof import("+JSON.stringify(spec)+")."+name+"<"+specSpan+">>): void;");
  v.inputs.requirements(base,extra);
  const filter=when.list+".iter().some("+when.arg+" => "+when.arg+"."+when.method+"() !== null)";
  const call=input.cx+"."+fn.name+"("+name+"({ "+fieldsTS.join(", ")+" }));";
  lines.push("const "+target+" = "+input.cx+"."+input.field+";","const "+local+" = "+chain+"null;",
    "if ("+local+"?.tag === "+pattern.kind+"."+ref.variant+" && "+JSON.stringify(when.list)+" in "+local+") {\n"+
    indent("const { "+when.list+" } = "+local+";\nif ("+filter+") {\n"+indent(call)+"\n}")+"\n}");
  return end;
}
