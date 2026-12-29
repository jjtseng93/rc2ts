import {bind,read,inside} from "./choice-head";
import {parts,close,outside,type Row} from "./item-syntax";
import {groupEnd,cfgMatches} from "./rust";
import {need} from "./traversal-model";
import {members} from "./receiver-types";
import {typeName,memberName} from "./record-fields";
import {stringToken,indent} from "./record-code";
import {MethodSyntax} from "./method-syntax";
import type {RecordIndex} from "./record-index";
import {same} from "./query-contract";
import {visitorSource} from "./visitor-source";
import {gccSymbolInputs} from "./gcc-symbol-inputs";

type Notes=(n:number,...keys:string[])=>string;
const brace=(text:string)=>"{\n"+indent(text)+"\n}";

// cfg on individual arguments and nested statements survives the initial
// item pass. Apply the same feature set and stop at the same delimiter.
function enabled(row:Row,flags:ReadonlySet<string>){
  const out:Row=[];
  for(let i=0;i<row.length;){
    if(row[i]!=="#"||row[i+2]!=="cfg"){out.push(row[i++]);continue;}
    const end=groupEnd(row,i+1);
    const {predicate}=read(row.slice(i,end),"#[cfg(@@@predicate)]");
    i=end;
    if(cfgMatches(predicate,flags))continue;
    const stop=outside(row,row[i+1]===":"?",":";",i);
    need(stop<row.length&&!row.slice(i,stop).includes("{"),"conditional argument or statement");
    i=stop+1;
  }
  return out;
}

function input(row:Row):string{
  if(bind(row,"&str")||bind(row,"&'@life str"))return "string";
  if(bind(row,"Instance<'tcx>"))return "Instance<tcx>";
  if(bind(row,"&FnAbi<'tcx,Ty<'tcx>>"))return "FnAbi<gcc,tcx>";
  if(bind(row,"&CodegenCx<'gcc,'_>"))return "CodegenCx<gcc,tcx>";
  if(bind(row,"&[Type<'gcc>]"))return "readonly Type<gcc>[]";
  if(row[0]==="Option"&&close(row,1)===row.length-1)return "Option<"+input(row.slice(2,-1))+">";
  if(bind(row,"@name<'gcc>")&&["Function","Type","FnAttribute","RValue","LValue"].includes(row[0]))return row[0]+"<gcc>";
  if(row.length===1&&["GlobalKind","Symbol","bool"].includes(row[0]))return row[0]==="bool"?"boolean":row[0];
  throw SyntaxError("unknown declaration input "+row.join(" "));
}

function interpolate(token:string,scope:Set<string>){
  const s=stringToken(token);
  need(s!==undefined,"diagnostic message");
  const groups=s.split(/\{([\p{ID_Start}_][\p{ID_Continue}_]*)\}/u);
  return groups.map((p,i)=>{
    if(i%2){need(scope.has(p),"format argument "+p);return typeName(p);}
    need(!/[{}]/.test(p),"unsupported diagnostic format");
    return JSON.stringify(p);
  }).join(" + ");
}

class Declarations{
  readonly names=new Set(["symbol_name","name","tcx","sess","dcx","fatal","target","is_like_darwin","is_like_windows","arch",
    "generate_local_symbol_name","context","new_global","globals","borrow","get","global","borrow_mut","insert","linkage",
    "set","is_definition","set_tls_model","tls_model","add_attribute","as_str","make_pointer","type_i32","type_void","gcc_type",
    "gcc_cconv","return_type","arguments_type","is_c_variadic","on_stack_function_params","on_stack_param_indices",
    "has_indirect_return","set_indirect_return","functions_with_indirect_return","entry","or_insert_with","new_local",
    "set_named_return_value","fn_attributes","new_function","new_parameter","functions","contains_key","new_block",
    "push","to_rvalue","new_call","add_eval","end_with_void_return","end_with_return","ends_with","to_string","new_type"]);
  constructor(readonly notes:Notes,readonly entry:string,readonly helper:string){}
  expr(t:Row,scope:Set<string>):string{
    const e=(r:Row)=>this.expr(r,scope);
    if(t[0]==="&")return e(t.slice(1));
    if(t[0]==="[")return "["+parts(inside(t,"["),true).map(e).join(", ")+"]";
    if(t[0]==="(")return "("+e(inside(t,"("))+")";
    if(t[0]==="||")return "() => "+this.block(inside(t.slice(1)),new Set(scope));
    for(const [key,op] of [["||","||"],["&&","&&"],["==","==="],["!=","!=="]]){
      const pos=outside(t,key);
      if(pos===t.length)continue;
      const left=e(t.slice(0,pos)),right=e(t.slice(pos+1));
      if(key==="=="&&bind(t.slice(pos+1),"@cx.type_void()"))return left+".eq("+right+")";
      return left+" "+op+" "+right;
    }
    if(bind(t,"vec![]"))return "[]";
    const negated=bind(t,"!matches!(@v,GlobalKind::@k)");
    if(negated)return e(negated.v)+" !== "+e(["GlobalKind","::",...negated.k]);
    if(t[0]==="Some")return e(inside(t.slice(1),"("));
    if(t[0]==="bug"||t[0]==="format"){
      const m=read(t,"@macro!(@@msg)");
      const text=interpolate(m.msg[0],scope);
      return t[0]==="bug"?"bug("+text+")":text;
    }
    if(t[0]===this.entry){
      const fields=inside(t.slice(1));
      need(bind(fields,"global,is_definition")||bind(fields,"global,is_definition:true"),"named global fields");
      return "{"+parts(fields,true).map(f=>f.length===1?e(f):"is_definition: true").join(", ")+"}";
    }
    if(t.includes("enumerate")){
      const p=read(t,"@params.iter().enumerate().map(|(@i,@param)|@@@body).collect()");
      const v=p.body[0]==="{"?inside(p.body):p.body;
      const q=read(v,"@cx.context.new_parameter(None,*@param,format!(@@fmt,@i))",p);
      const format=stringToken(q.fmt[0])?.split("{}");
      need(format?.length===2&&format[1]===""&&!/[{}]/.test(format[0]),"parameter format");
      return e(p.params)+".map(("+typeName(p.param[0])+", "+typeName(p.i[0])+") => "+e(q.cx)+
        ".context.new_parameter(null, "+p.param[0]+", "+JSON.stringify(format[0])+" + "+p.i[0]+"))";
    }
    const c=new MethodSyntax(t),id=c.take(),str=stringToken(id);
    if(str!==undefined){c.done();return JSON.stringify(str);}
    let out:string;
    if(id==="self")out="this";
    else if(id==="None")out="null";
    else if(id==="true"||id==="false")out=id;
    else if(["GlobalKind","FunctionType","FnAttribute","VarAttribute","Arch"].includes(id)){
      c.need("::");out=id+"."+typeName(c.take());
    }else{
      need(scope.has(id)||id===this.helper,"unbound input "+id);
      out=typeName(id);
    }
    while(c.peek()){
      if(c.peek()==="("){out+="("+parts(c.group("("),true).map(e).join(", ")+")";continue;}
      if(c.peek()==="["){out+=".index("+e(c.group("["))+")";continue;}
      c.need(".");
      const name=memberName(c.take());
      if(name==="map"){
        read(c.group("("),"|@named|@named.global.get_address(None)");c.done();
        return out+"?.global.get_address(null) ?? null";
      }
      need(this.names.has(name),"unknown context member "+name);
      if(name==="new_type"){c.need("::","<","u8",">","(",")");out+='.new_type("u8")';}
      else out+="."+(name==="to_string"?"toString":name==="ends_with"?"endsWith":name);
    }
    return out;
  }
  block(row:Row,scope:Set<string>,lines:string[]=[]){
    const vectors=new Set<string>();
    const e=(t:Row)=>this.expr(t,scope);
    for(let i=0;i<row.length;){
      const key=row[i],note=this.notes(0,...row.slice(i,i+2));
      if(key==="if"||key==="for"){
        const open=outside(row,"{",i),end=groupEnd(row,open);
        const head=row.slice(i+1,open),child=new Set(scope);
        let prefix:string;
        const locals:string[]=[];
        if(key==="for"){
          const a=read(head,"@v in @@@iter");
          const name=typeName(a.v[0]);
          const borrowed=bind(a.iter,"&@items");
          if(borrowed){
            const items=e(borrowed.items);
            // A collected Vec is dense and cannot change under the shared borrow.
            need(vectors.has(items),"borrowed vector");
            let index="i";while(child.has(index)||index===name||row.includes(index))index+="_";
            prefix="for (let "+index+" = 0; "+index+" < "+items+".length; "+index+"++)";
            locals.push("const "+name+" = "+items+"["+index+"];");
          }else prefix="for (let "+name+" of "+e(a.iter)+")";
          child.add(name);
        }else if(head[0]==="let"){
          const a=read(head,"let Some(@v)=@@@rhs");
          const name=typeName(a.v[0]),rhs=e(a.rhs);
          if(name===rhs)prefix="if ("+name+" !== null)";
          else if(a.rhs.length===1)prefix="if ("+rhs+" !== null)";
          else prefix="let "+name+" = "+rhs+";\nif ("+name+" !== undefined)";
          child.add(name);
          if(a.rhs.length===1&&name!==rhs)locals.push("const "+name+" = "+rhs+";");
        }else prefix="if ("+e(head)+")";
        let block=prefix+" "+this.block(row.slice(open+1,end-1),child,locals);
        i=end;
        if(row[i]==="else"){
          const stop=groupEnd(row,i+1);
          block+=" else "+this.block(row.slice(i+2,stop-1),new Set(scope));i=stop;
        }
        lines.push(note+block);continue;
      }
      const stop=outside(row,";",i),r=row.slice(i,stop);
      if(key==="let"){
        const fallback=bind(r,"let Some(@v)=@s.strip_prefix('\\x01')else{return @s;}");
        if(fallback){
          const name=typeName(fallback.v[0]),s=e(fallback.s);
          lines.push(note+'if (!'+s+'.startsWith("\\x01")) return '+s+";","let "+name+" = "+s+".slice(1);");
          scope.add(name);
        }else{
          const k=r[1]==="mut"?2:1,id=typeName(r[k]),eq=outside(r,"=");
          need(eq===k+1||bind(r.slice(k+1,eq),":Vec<_>"),"local type");
          const init=r.slice(eq+1);
          const code=init[0]==="if"?"(() => "+this.block(init,new Set(scope))+")()":e(init);
          lines.push(note+"let "+id+" = "+code+";");
          if(init.includes("enumerate")&&init.includes("collect"))vectors.add(id);
          scope.add(id);
        }
      }else{
        const isReturn=key==="return"||stop===row.length;
        lines.push(note+(isReturn?"return ":"")+e(key==="return"?r.slice(1):r)+";");
      }
      i=stop+1;
    }
    return brace(lines.join("\n"));
  }
  method(t:Row,free=false){
    const id=typeName(t[1]),start=outside(t,"("),end=groupEnd(t,start),body=outside(t,"{",end);
    need(t[0]==="fn"&&t[end]==="->"&&(start===2||bind(t.slice(2,start),"<'@life>")),"backend signature");
    const params=parts(t.slice(start+1,end-1)),scope=new Set<string>();
    if(!free)need(bind(params.shift()??[],"&self"),"borrowed context");
    const args=params.map(r=>{
      need(r[1]===":"&&!scope.has(r[0]),"declaration argument");
      scope.add(r[0]);
      return typeName(r[0])+": "+input(r.slice(2));
    });
    const head=this.notes(0,"fn",id)+(free?"function ":"")+id+(free?"<gcc, tcx>":"")+
      "("+args.join(", ")+"): "+input(t.slice(end+1,body));
    return head+" "+this.block(inside(t.slice(body)),scope);
  }
}

export function gccSymbols(tokens:Row,get:()=>RecordIndex,cfg:ReadonlySet<string>,compat:string){
  if(!["new_global","new_parameter","or_insert_with","VarAttribute","FnAbiGccExt","set_indirect_return"].every(k=>tokens.includes(k)))return;
  const {a,d,notes}=visitorSource(tokens,row=>({a:read(enabled(row,cfg),`
    #[derive(Clone,Copy)]pub struct @Entry<'gcc>{pub global:LValue<'gcc>,pub is_definition:bool,}
    impl<'gcc,'tcx> CodegenCx<'gcc,'tcx> @@methods
    fn @helper<'gcc> @@helperArgs -> Function<'gcc> @@helperBody`)}));
  const ctx=get(),s=ctx.scope;
  const groups=["gccjit:FnAttribute ToRValue VarAttribute Function FunctionType GlobalKind LValue RValue Type",
    "rustc_codegen_ssa::traits:BaseTypeCodegenMethods","rustc_middle::ty:Instance Ty","rustc_span:Symbol bug",
    "rustc_target::callconv:FnAbi","rustc_target::spec:Arch","crate::abi:FnAbiGccExt","crate::context:CodegenCx"];
  const pending=new Set(groups.flatMap(g=>{
    const k=g.lastIndexOf(":");
    return g.slice(k+1).split(" ").map(n=>g.slice(0,k)+"::"+n);
  }));
  for(const u of d.uses){
    need(!u.glob&&!u.vis&&u.local===u.path.at(-1)&&pending.delete(u.path.join("::")),"declaration import");
    if(u.local==="bug")continue;
    const b=s.find(u.path);need(b&&b.name===u.local,"declaration binding "+u.local);same(s,u.local,b);
  }
  need(!pending.size,"missing backend imports");
  const entry=typeName(a.Entry[0]),helper=typeName(a.helper[0]),ops=new Declarations(notes,entry,helper);
  const methods=[...members(a.methods,0)];
  for(const m of methods){
    need(m.vis==="pub"&&(!m.attrs.length||bind(m.row.slice(0,m.start-1),"#[expect(clippy::disallowed_methods)]")),"backend visibility");
    ops.names.add(typeName(m.row[m.start+1]));
  }
  const before=notes(0,"pub","struct"),decl=methods.map(m=>ops.method(m.row.slice(m.start))).join("\n\n");
  const fn=ops.method(["fn",helper,"<","'","gcc",">",...a.helperArgs,"->","Function","<","'","gcc",">",...a.helperBody],true);
  const {api,target}=gccSymbolInputs(ctx);
  return `import {FnAttribute, VarAttribute, type Function, FunctionType, GlobalKind, type LValue, type RValue, type Type, type Instance, type Symbol, type FnAbi, Inputs, type RefCell, type Table, type Option} from "${api}";
import {Arch} from "${target}";
import {bug} from "${compat}";

${before}export type ${entry}<gcc> = {
    global: LValue<gcc>,
    is_definition: boolean,
};

export abstract class CodegenCx<gcc, tcx> extends Inputs<gcc, tcx> {
    abstract readonly globals: RefCell<Pick<Table<string, ${entry}<gcc>>,"get"|"insert">>;

${indent(decl)}
}

${fn}
`+notes(0);
}
