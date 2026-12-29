// Constructors and destructors of generic-argument sequences. Match the Rust
// signatures, argument order, payload tags and slice patterns independently.
import {bind,inside,read} from "./choice-head";
import {parts,type Row} from "./item-syntax";
import {arms} from "./query-patterns";
import {members} from "./receiver-types";
import {indent,stringToken} from "./record-code";
import {memberName} from "./record-fields";
import {need} from "./traversal-model";

function argumentType(row:Row){
  const path=row.join("");
  if(["Ty<'tcx>","Const<'tcx>","TyCtxt<'tcx>"].includes(path))return row[0]+"<$tcx>";
  if(path==="implIntoIterator<Item=Const<'tcx>>")return "IntoIterator<Const<$tcx>>";
  if(path==="Vec<Const<'tcx>>")return "Vec<Const<$tcx>>";
  need(["mir::BinOp","mir::UnOp","CastKind"].includes(path),"argument type "+path);
  return path.replace("::",".");
}
function local(s:string){return s==="arguments"?"$arguments":memberName(s);}

function sequence(parameters:Row,value:Row,name:string,kind:string,key:Map<string,string>){
  const args=new Map<string,string>(),head:string[]=[];
  for(const pair of parts(inside(parameters,"("))){
    const r=read(pair,"@id:@@@type"),id=local(r.id[0]),type=argumentType(r.type);
    need(!args.has(id)&&!["args","iter","into_iter",name,kind].includes(id),"argument binding");
    args.set(id,type);
    head.push(id+": "+type);
  }
  const v=read(value,"let args=@cx.mk_args_from_iter::<_,ty::GenericArg<'tcx>>@@input;Self@@record");
  need(args.get(local(v.cx[0]))==="TyCtxt<$tcx>","context receiver");
  const src=parts(inside(v.input,"("));
  need(src.length===1,"single iterator");
  const chain=bind(src[0],"@@xs.into_iter().chain(@tail.into_iter().map(|@ct|@ct.into()))");
  const xs=chain??read(src[0],"@@xs.into_iter()");
  let items="into_iter(["+parts(inside(xs.xs,"[")).map(row=>{
    const id=local(read(row,"@id.into()").id[0]);
    need(["Ty<$tcx>","Const<$tcx>"].includes(args.get(id)??""),"argument conversion");
    return id+".into()";
  }).join(", ")+"])";
  if(chain){
    const tail=local(chain.tail[0]),ct=local(chain.ct[0]);
    need(args.get(tail)==="IntoIterator<Const<$tcx>>","tail conversion");
    items+="\n    .chain(iter("+tail+").map("+ct+" => "+ct+".into()))";
  }
  const data=inside(v.record);
  const tagged=bind(data,"kind:"+kind+"::@tag(@op),args");
  const tag=(tagged??read(data,"kind:"+kind+"::@tag,args")).tag[0];
  const op=tagged&&local(tagged.op[0]);
  need(key.has(tag)&&key.get(tag)===(op?args.get(op):""),"argument payload");
  return {tag,header:head.join(", "),code:`let args = ${local(v.cx[0])}.mk_args_from_iter<ty.GenericArg<$tcx>>(
${indent(items)},
)
return ${name}(${kind}.${tag}${op?"("+op+")":""}, args)`};
}

function unpack(sig:Row,body:Row,kind:string,key:Map<string,string>,matches:Set<string>){
  const check=read(body,"assert_matches!@@guard;@@@tail");
  const payload=bind(check.guard,"(self.kind,"+kind+"::@tag(_))");
  const tag=(payload??read(check.guard,"(self.kind,"+kind+"::@tag)")).tag[0];
  need(key.has(tag)&&Boolean(key.get(tag))===Boolean(payload),"slice pattern payload");
  const letArgs=bind(check.tail,"let @id=self.args(); match @id.as_slice()@@cases");
  const cases=letArgs??read(check.tail,"match self.args().as_slice()@@cases");
  const a=arms(inside(cases.cases));
  need(a.length===2&&a.every(arm=>arm.patterns.length===1)&&a[1].patterns[0].join("")==="_","slice fallback");
  let tail="";
  const names=parts(inside(a[0].patterns[0],"[")).map(row=>{
    need(!tail,"rest position");
    if(row.length===1)return local(row[0]);
    need(row.slice(1).join("")==="@..","slice rest");tail=local(row[0]);
    return "..."+tail;
  });
  const fields=parts(inside(a[0].body,"(")),types=parts(inside(sig,"(")).map(argumentType);
  need(names.length>0&&new Set(names).size===names.length&&types.length===fields.length,"slice components");
  const output=fields.map((row,i)=>{
    if(types[i]==="Vec<Const<$tcx>>"){
      const map=read(row,"@id.iter().map(|@arg|@arg.expect_const()).collect()");
      const arg=local(map.arg[0]);
      need(local(map.id[0])===tail,"slice tail");
      return tail+".map("+arg+" => "+arg+".expect_const())";
    }
    const call=read(row,"@id.@method()"),id=local(call.id[0]);
    need(names.includes(id)&&["Const<$tcx>","Ty<$tcx>"].includes(types[i])&&
      call.method[0]==="expect_"+types[i].split("<")[0].toLowerCase(),"argument expectation");
    return id+"."+call.method[0]+"()";
  });
  const message=stringToken(read(a[1].body,"bug!(@@text)").text[0]);
  need(message&&/^[^{}]*\{self:\?\}[^{}]*$/u.test(message)&&!names.includes("self"),"bug diagnostic");
  const mode=(tail?"tail":"len")+(names.length-Number(!!tail));
  matches.add(mode);
  const receiver=letArgs?local(letArgs.id[0]):"self.args()";
  const lines=[`assert_matches(self.kind.tag === Tag.${tag})`];
  if(letArgs)lines.push(`let ${receiver} = self.args()`);
  lines.push(`return match.${mode}(${receiver}.as_slice(),
    ([${names.join(", ")}]) => [${output.join(", ")}],
    () => bug(${JSON.stringify(message)}, self))`);
  return {tag,header:"self: Self): ["+types.join(", ")+"]",code:lines.join("\n")};
}

export function sliceMethods(impl:Row,name:string,kind:string,key:Map<string,string>){
  const matches=new Set<string>(),names=new Set<string>(),build=new Set<string>(),test=new Set<string>(),methods:string[]=[];
  for(const d of members(impl,0)){
    const fn=read(d.row,d.row[2]==="args"?"pub fn @method@@params->ty::GenericArgs<'tcx>@@body":"pub fn @method@@params->@@returns@@body");
    const id=memberName(fn.method[0]),body=inside(fn.body);
    need(!names.has(id),"distinct methods");
    names.add(id);
    if(id==="args"){
      read(d.row,"pub fn args(self)->ty::GenericArgs<'tcx>{self.args}");
      methods.push("args(self: Self): ty.GenericArgs<$tcx> { return self.args() },");
    }else if(id==="new"){
      read(d.row,"pub fn new(kind:"+kind+",args:ty::GenericArgs<'tcx>)->Self{Self{kind,args}}");
      methods.push(`new(kind: ${kind}, args: ty.GenericArgs<$tcx>): Self { return ${name}(kind, args) },`);
    }else if(fn.returns[0]==="Self"){
      const value=sequence(fn.params,body,name,kind,key);
      build.add(value.tag);
      methods.push(`${id}(${value.header}): Self {\n${indent(value.code)}\n},`);
    }else{
      read(fn.params,"(self)");
      const value=unpack(fn.returns,body,kind,key,matches);
      test.add(value.tag);
      methods.push(`${id}(${value.header} {\n${indent(value.code)}\n},`);
    }
  }
  need(names.has("new")&&names.has("args")&&build.size===key.size&&test.size===key.size,"complete constructors and selectors");
  return {methods:indent(methods.join("\n")),matches};
}
