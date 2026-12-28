// Lower a narrow statement language shared by recursive query walkers.
// All callee names and receiver fields must belong to the active impl or
// typed host input. Each scope gets its own names, including Rust shadowing.
import {parts,type Row} from "./item-syntax";
import {verifyEvent} from "./linked-schema";
import {MethodSyntax} from "./method-syntax";
import {arms,cases,indent,until,type Arms,type Domain} from "./query-patterns";
import type {Method} from "./receiver-types";
import {stringToken} from "./record-code";
import {memberName,typeName} from "./record-fields";
import type {RecordScope} from "./record-index";
import {shape,requireShape,type Capture} from "./record-repetitions";
import {need} from "./traversal-model";

export type Walker={
  n:Capture; scope:RecordScope; domains:Map<string,Domain>; fields:Set<string>;
  methods:Map<string,Method>; getters:Map<string,string>;
};
type Vars=Map<string,string>;

const inputs=new Map([
  ["kind",0],["as_local",0],["did",0],["all_fields",0],["inputs",0],["output",0],
  ["skip_binder",0],["instantiate_identity",0],["skip_norm_wip",0],["expect_local",0],
  ["projection_bounds",0],["principal",0],["is_empty",0],["with",1],["expand_free_alias_tys",1],
  ["def_path_str",1],["def_span",1],["generics_of",1],["type_of",1],["fn_sig",1],["variances_of",1],
  ["definitions",0],["def_kind",1],["adt_def",1],["variants",0],["ctor_def_id",0]
]);
const receiverFields=new Set(["did","args","index","mutbl","ty","term"]);
export class Walk {
  private paired?:{local:string;remote:string};
  constructor(readonly model:Walker,readonly variables:Vars,readonly depth=0){}
  child(){
    const block=new Walk(this.model,new Map(this.variables),this.depth+1);
    block.paired=this.paired;
    return block;
  }
  bind(name:string){
    typeName(name);
    need(name!=="self"&&name!=="debug"&&name!=="bug"&&name!=="span_bug"&&name!=="instrument"&&
      (!this.model.methods.has(name)||this.model.getters.has(name))&&!/^k\d*$/.test(name)&&name!=="localId"&&name!=="exit","visitor binding "+name);
    const target=this.variables.has(name)&&[...this.variables.values()].includes(name)?name+"_"+this.depth:name;
    need(![...this.variables.values()].includes(target),"shadowed binding "+name);
    this.variables.set(name,target);
    return target;
  }
  read(name:string){
    const v=this.variables.get(name);
    need(v,"unknown visitor local "+name);
    return v;
  }
  expression(row:Row):string{
    const {n,methods,fields,getters}=this.model;
    const c=new MethodSyntax(row);
    if(c.accept("&")){
      if(c.accept("ty","::","TypeAndMut")){
        const pair=shape(c.group("{"),"ty,mutbl");c.done();
        need(pair,"type/mutability argument");
        return "{ ty: "+this.read("ty")+", mutbl: "+this.read("mutbl")+" }";
      }
    }
    const root=c.take();
    let js=this.read(root),first=true;
    while(c.accept(".")){
      const key=memberName(c.take());
      if(c.peek()==="("){
        const args=parts(c.group("(")).map(p=>this.expression(p));
        if(first&&(root==="self"||root===n.target)){
          const m=methods.get(key);
          need(m&&m.params.length===args.length,"missing self method "+key);
          js=(getters.get(key)??key)+"("+[js,...args].join(", ")+")";
        }else{
          need(inputs.get(key)===args.length,"unavailable visitor call "+key);
          js+="."+key+"("+args.join(", ")+")";
        }
      }else{
        need(first&&root==="self"?fields.has(key):receiverFields.has(key),"visitor field "+key);
        js+="."+key;
      }
      first=false;
    }
    c.done();return js;
  }
  macro(name:string,row:Row){
    const args=parts(row);
    if(name==="unimplemented"&&!args.length)return 'throw Error("not implemented");';
    if(name==="span_bug"){
      const message=stringToken(args[1]?.[0]);
      need(args.length===2&&args[1].length===1&&message&&!/[{}]/.test(message),"span bug message");
      return 'span_bug('+this.expression(args[0])+', '+JSON.stringify(message)+');';
    }
    const message=stringToken(args[0]?.[0]);
    need(message&&args[0].length===1,"visitor format");
    const values=args.slice(1).map(arg=>this.expression(arg));
    if(name==="debug"){
      verifyEvent(this.model.scope,name,row);
      const slots=message.match(/\{(?::\?)?\}/g)??[];
      need(slots.length===values.length&&values.length>0&&!/[{}]/.test(message.replace(/\{(?::\?)?\}/g,"")),"debug count");
      return 'debug('+JSON.stringify(message)+')?.('+(values.length===1?values[0]:"["+values.join(", ")+"]")+");";
    }
    const match=/^([^{}]*)\{(\w*|:\?)\}([^{}]*)$/.exec(message);
    need(name==="bug"&&match,"unsupported error macro "+name);
    const field=match[2],debug=field===":?";
    const local=!field||debug?values[0]:this.read(field);
    need(values.length===(!field||debug?1:0),"error payload");
    return 'bug('+JSON.stringify(match[1]+"{:?}"+match[3])+', '+local+(debug?".debug()":".display()")+");";
  }
  private destructure(c:MethodSyntax){
    const {n}=this.model,names={...n};
    requireShape(c.group("("),"@local,@remote",names);
    c.need("=","if","let","Some","(");
    const id=typeName(c.take());
    c.need(")","=",id,".","as_local","(",")");
    requireShape(c.group("{"),"(Some(self.@state.@starts[&@id]),None)",{id,...names});
    c.need("else");
    requireShape(c.group("{"),"(None,Some(self.@accessor().variances_of(@id)))",{id,...names});
    c.need(";");
    const arg=this.read(id),local=this.bind(names.local),remote=this.bind(names.remote);
    this.paired={local,remote};
    const accessor=this.model.getters.get(n.accessor)!;
    return ["let localId = "+arg+".as_local();","let "+local+" = localId === null ? null : self."+n.state+"."+n.starts+".index(localId);",
      "let "+remote+" = localId === null ? "+accessor+"(self).variances_of("+arg+") : null;"];
  }
  private alternative(c:MethodSyntax,name:string){
    const {n}=this.model,pattern={...n};
    c.need("if","let","Some","(",n.index,"(");
    const start=typeName(c.take());
    c.need(")",")","=");
    const at=this.read(c.take());
    pattern.start=start;
    requireShape(c.group("{"),"self.@state.@terms[@start+@i]",pattern);
    c.need("else");
    requireShape(c.group("{"),"self.@lookup(@remote.as_ref().unwrap()[@i])",pattern);
    c.need(";");
    const i=this.read(pattern.i),remote=this.read(pattern.remote);
    need(this.paired?.local===at&&this.paired.remote===remote,"unmatched local/remote alternatives");
    return ["let "+this.bind(name)+" = "+at+" !== null",
      "    ? self."+n.state+"."+n.terms+".index("+at+" + "+i+")",
      "    : "+n.lookup+"(self, index("+remote+"!, "+i+"));"];
  }
  private letStatement(c:MethodSyntax){
    if(c.peek()==="(")return this.destructure(c);
    const {n}=this.model,name=typeName(c.take());
    c.need("=");
    if(c.peek()==="if")return this.alternative(c,name);
    const row=until(c,";");c.need(";");
    let result:string;
    const hit=shape(row,"self.@state.@starts[&@id]",{...n});
    if(hit)result="self."+n.state+"."+n.starts+".index("+this.read(hit.id)+")";
    else if(shape(row,"&@item{@offset}",{...n}))result="{ "+n.offset+": "+this.read(n.offset)+" }";
    else result=this.expression(row);
    return ["let "+this.bind(name)+" = "+result+";"];
  }
  private forLoop(c:MethodSyntax){
    const inner=this.child();
    let lhs:string,expr:string;
    if(c.peek()==="("){
      const pair=shape(c.group("("),"@slot,@arg");need(pair,"enumerated for");
      lhs="["+inner.bind(pair.slot)+", "+inner.bind(pair.arg)+"]";
      c.need("in");const args=shape(until(c,"{"),"@args.iter().enumerate()");need(args,"enumeration");
      expr=this.read(args.args)+".entries()";
    }else{
      c.accept("&");
      lhs=inner.bind(c.take());
      c.need("in");
      expr=this.expression(until(c,"{"));
    }
    return ["for (let "+lhs+" of "+expr+") {",...indent(inner.block(c.group("{"))),"}"];
  }
  private conditional(c:MethodSyntax){
    const inner=this.child();
    if(c.accept("let","Some","(")){
      const name=inner.bind(c.take());c.need(")","=");
      return ["let "+name+" = "+this.expression(until(c,"{"))+";","if ("+name+" !== null) {",
        ...indent(inner.block(c.group("{"))),"}"];
    }
    const row=until(c,"{"),args=shape(row,"@args.is_empty()");
    const cond=args?this.read(args.args)+".length === 0":this.expression(row);
    return ["if ("+cond+") {",...indent(inner.block(c.group("{"))),"}"];
  }
  private aliases(rows:Arms,name:string){
    const aliases=rows.filter(arm=>arm.patterns[0].slice(0,3).join("")==="ty::Alias");
    if(!aliases.length)return;
    need(aliases.length===2&&aliases.every(a=>a.patterns.length===1),"alias arms");
    const entries=aliases.map(a=>{
      const c=new MethodSyntax(a.patterns[0]);
      c.need("ty","::","Alias","(","_",",","ty","::","AliasTy","{","kind",":");
      const kinds:Row=[];
      do{
        c.need("ty","::");
        kinds.push(typeName(c.take()));
        c.need("{","..","}");
      }while(c.accept("|"));
      c.need(",");
      const arg=c.peek()!==".."?typeName(c.take()):null;
      if(arg)c.need(",");
      c.need("..","}");c.accept(",");c.need(")");c.done();
      need(!arg||arg==="args","alias arguments");
      return {kinds,arg,body:a.body};
    });
    const left=new Set(this.model.domains.get("AliasTyKind")!.variants.keys());
    const lines:Row=[];
    for(const {kinds,arg,body} of entries){
      const child=this.child();
      for(const key of kinds){
        need(left.delete(key),"invalid alias kind "+key);
        lines.push('case '+JSON.stringify(key)+':');
      }
      lines[lines.length-1]+=" {";
      if(arg)lines.push("    let "+child.bind(arg)+" = "+name+".Alias1.args;");
      lines.push(...indent(child.block(body)),"    break;","}");
    }
    need(!left.size,"incomplete alias match");
    rows.splice(rows.indexOf(aliases[1]),1);
    aliases[0].patterns=[["ty","::","Alias","(","..",")"]];
    return {row:aliases[0].body,code:["switch ("+name+".Alias1.kind) {",...indent(lines),"}"]};
  }
  private match(c:MethodSyntax){
    const value=until(c,"{"),rows=arms(c.group("{"));
    const name=this.depth?"k"+this.depth:"k";
    const first=rows[0]?.patterns[0];
    need(first,"empty match");
    const end=first[3]==="::"?4:2,path=first.slice(0,end-1).join("");
    const found=[...this.model.domains].filter(([,d])=>d.path===path&&d.variants.has(first[end]));
    need(found.length===1,"unknown or ambiguous match domain "+first.join(""));
    const [tag,domain]=found[0];
    const target=this.expression(value[0]==="*"?value.slice(1):value);
    const alias=tag==="TyKind"?this.aliases(rows,name):undefined;
    const special=new Map<Row,string>();
    if(alias)special.set(alias.row,"Alias1");
    const result=cases(rows,domain,name,special,(body,bindings)=>{
      const child=this.child();
      if(alias&&body===alias.row)return alias.code;
      const decls=bindings.map(b=>"let "+child.bind(b.name)+" = "+b.source+";");
      return [...decls,...child.block(body)];
    });
    return [...(domain.bare?[]:["let "+name+" = "+target+";"]),
      "switch ("+(domain.bare?target:"true")+") {",...indent(result),"}"];
  }
  block(body:Row){
    const c=new MethodSyntax(body),out:Row=[];
    while(c.peek()!==undefined){
      if(c.accept("if"))out.push(...this.conditional(c));
      else if(c.accept("for"))out.push(...this.forLoop(c));
      else if(c.accept("match"))out.push(...this.match(c));
      else if(c.accept("let"))out.push(...this.letStatement(c));
      else if(c.accept("return",";"))out.push("return;");
      else if(c.rest()[1]==="!"){
        const name=c.take();c.need("!");
        out.push(this.macro(name,c.group("(")));
        c.accept(";");
      }else{
        const row=until(c,";");
        need(row[0]==="self"||row[0]===this.model.n.target,"unsupported visitor statement");
        out.push(this.expression(row)+";");
        c.accept(";");
      }
    }
    return out;
  }
}
