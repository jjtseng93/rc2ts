// Typed caller for fixed-width byte scans. Keep loops, masks, offsets,
// subslices and architecture intrinsics in source order. The host owns
// only the implementation of the byte views and intrinsic operations.
import {BodyReader,type Expr,type Statement} from "./body-syntax";
import {typeName} from "./record-fields";
import type {Row} from "./item-syntax";
import {shape} from "./record-repetitions";
import {indent} from "./record-code";

type Value={code:string;kind:string;mutable?:boolean;size?:number};
type Scope=Map<string,Value>;
function need(v:unknown,why:string):asserts v{
  if(!v)throw SyntaxError("invalid byte kernel "+why);
}
function typed(v:Value,kind:string){
  need(v.kind===kind,"expected "+kind+", got "+v.kind);
  return v.code;
}
function bind(env:Scope,name:string,val:Value){
  const id=typeName(name),old=env.get(id);
  const code=old?"$"+old.code:id;
  env.set(id,{...val,code});
  return code;
}
const num="usize",mask="mask",bool="bool";
const vector="i8x16",predicate="predicate",broadcast="broadcast";
const operations=new Map<string,string[]>([
  ["_mm_loadu_si128",[vector,"__m128i"]],["_mm_set1_epi8",[broadcast,"i8"]],
  ["_mm_cmplt_epi8",[predicate,vector,broadcast]],["_mm_cmpeq_epi8",[predicate,vector,broadcast]],
  ["_mm_movemask_epi8",[mask,predicate]],["lsx_vld",[vector,"i8ptr"]],
  ["lsx_vseqi_b",[predicate,vector]],["lsx_vpickve2gr_w",[mask,"maskWord"]]
]);

export class ByteKernel {
  constructor(readonly helpers:Set<string>,readonly position:string,readonly scan:string,
    readonly feature:string,readonly arch:Row,readonly notes:Map<number,Row>){}
  private temporary=0;
  private use(id:string){
    this.helpers.add(id);
    return id;
  }
  private call(x:Extract<Expr,{kind:"call"}>,env:Scope):Value{
    const c=x.callee,values=x.args.map(a=>this.read(a,env));
    if(c.kind==="field"){
      const base=this.read(c.base,env),id=c.key;
      if(!values.length&&id==="as_chunks"&&c.types.length===1&&c.types[0].length===1){
        const width=env.get(c.types[0][0]);
        need(width?.size===16,"chunk size");
        return {kind:"split",code:this.use(id)+"("+typed(base,"bytes")+", "+width.code+")"};
      }
      need(!c.types.length,"method arguments");
      if(id==="push"&&values.length===1){
        // A nested position conversion in push loses the array receiver in
        // Bun Native when SourceFile also retains the completed line table.
        // A local evaluates the argument once before the original push.
        const pos="pos$"+this.temporary++;
        return {kind:"unit",code:"const "+pos+" = "+typed(values[0],"pos")+";\n"+typed(base,"lines")+".push("+pos+")"};
      }
      need(!values.length,"nullary method");
      if(id==="as_ptr")return {kind:"ptr",code:typed(base,"chunk")};
      if(id==="as_bytes")return {kind:"bytes",code:typed(base,"str")};
      if(id==="len"&&["str","bytes"].includes(base.kind))return {kind:num,code:base.code+".len()"};
      if(id==="trailing_zeros")return {kind:num,code:this.use(id)+"("+typed(base,mask)+")"};
      if(id==="iter")return {kind:"iter",code:typed(base,"chunks")+".iter()"};
      if(id==="enumerate")return {kind:"enumerate",code:typed(base,"iter")+".enumerate()"};
      throw SyntaxError("unverified byte method "+id);
    }
    need(c.kind==="path"&&!c.path.qualifier,"call");
    const {segments,args}=c.path;
    const id=segments.join("::"),g=args.flat();
    need(!env.has(segments[0]),"shadowed callee");
    if(id===this.scan&&!g.length&&values.length===5){
      const input=values.map((v,i)=>typed(v,["str",num,"pos","lines","chars"][i]));
      return {kind:num,code:id+"("+input.join(", ")+")"};
    }
    if((id===this.position||id===this.position+"::from_usize")&&!g.length&&values.length===1)
      return {kind:"pos",code:this.position+"."+(segments[1]??"from_u32")+"("+typed(values[0],num)+")"};
    const isLsx=id.startsWith("lsx_");
    need(this.feature===(isLsx?"lsx":"sse2"),"feature");
    if(isLsx&&id==="lsx_vmskltz_b"){
      need(!g.length&&values.length===1&&[predicate,vector].includes(values[0].kind),"mask operand");
      return {kind:"maskWord",code:this.use(id)+"("+values[0].code+")"};
    }
    const signature=operations.get(id);
    need(signature&&signature.length===values.length+1,"intrinsic "+id);
    const argsTS=values.map((v,i)=>{
      if(signature[i+1]==="i8"&&v.size===0)return v.code;
      return typed(v,signature[i+1]);
    });
    if(isLsx){
      if(id==="lsx_vseqi_b"){
        need(g.length===1&&g[0].join("")==="{b'\\n'asi32}","byte immediate");
        argsTS.push("10");
      }else need(g.length===1&&g[0].join("")==="0","zero offset");
    }else need(!g.length,"unexpected const parameter");
    return {kind:signature[0],code:this.use(id)+"("+argsTS.join(", ")+")"};
  }
  private read(x:Expr,env:Scope):Value{
    if(x.kind==="call")return this.call(x,env);
    if(x.kind==="path"){
      const id=x.path.segments.join("::"),v=env.get(id);
      need(v&&!x.path.qualifier&&!x.path.args.flat().length,"unknown variable "+id);
      return v;
    }
    if(x.kind==="block"&&x.modifier==="unsafe"&&x.statements.length===1){
      const stmt=x.statements[0];
      need(stmt.kind==="expr"&&!stmt.semi&&!stmt.attrs.length,"unsafe expression");
      return this.read(stmt.value,env);
    }
    if(x.kind==="cast"){
      const v=this.read(x.value,env),target=x.target.join(" ");
      if(target==="i8"&&v.size!==undefined&&v.size<128)return {kind:"i8",code:v.code};
      need(target==="* const __m128i"||target==="* const i8","pointer cast");
      return {kind:target.endsWith("i8")?"i8ptr":"__m128i",code:typed(v,"ptr")};
    }
    if(x.kind==="literal"){
      const code=x.token==="b'\\n'"?"10":x.token;
      need(/^\d+$/.test(code)&&Number.isSafeInteger(Number(code)),"literal");
      return {kind:num,code,size:Number(code)};
    }
    if(x.kind==="unary"&&x.op==="&"&&x.value.kind==="index"){
      const index=x.value.index;
      need(index.kind==="range"&&index.op===".."&&index.start&&!index.stop,"subslice");
      const base=typed(this.read(x.value.base,env),"str"),at=typed(this.read(index.start,env),num);
      return {kind:"str",code:base+".split_at("+at+")[1]"};
    }
    if(x.kind==="binary"){
      const a=this.read(x.lhs,env),b=this.read(x.rhs,env),op=x.op;
      if(["=","&="].includes(op)){
        need(a.mutable&&x.lhs.kind==="path"&&(op==="="||a.kind===mask),"mutable assignment");
        return {kind:"unit",code:a.code+" "+op+" "+typed(b,a.kind)};
      }
      if(["==","!=","<",">"].includes(op)){
        need([num,mask].includes(a.kind)&&(a.kind===b.kind||b.size===0),"comparison");
        return {kind:bool,code:a.code+" "+(op.length===2?op+"=":op)+" "+b.code};
      }
      const code=a.code+" "+op+" "+b.code;
      if(a.kind==="pos"&&b.kind==="pos"&&op==="+")return {kind:"pos",code};
      if(a.kind===mask&&op==="-"&&b.size===1)return {kind:mask,code};
      need(["+","-","*"].includes(op)&&a.kind===num&&b.kind===num,"integer operation");
      return {kind:num,code};
    }
    if(x.kind==="group"){
      const v=this.read(x.inner,env);
      return {kind:v.kind,code:"("+v.code+")"};
    }
    if(x.kind==="macro"&&x.path.segments.join("")==="assert"&&x.delimiter==="("){
      const conditions=new BodyReader(x.input).read(),stmt=conditions[0];
      need(conditions.length===1&&stmt.kind==="expr"&&!stmt.semi&&!stmt.attrs.length,"assert");
      return {kind:"unit",code:"assert("+typed(this.read(stmt.value,env),bool)+")"};
    }
    throw SyntaxError("unsupported byte operation "+x.kind);
  }
  private block(x:Expr,env:Scope):string{
    need(x.kind==="block"&&!x.modifier&&!x.label,"block");
    return "{\n"+indent(this.emit(x.statements,new Map(env)))+"\n}";
  }
  private emit(stmts:Statement[],env:Scope):string{
    const lines:Row=[];
    for(const stmt of stmts){
      const notes=this.notes.get(stmt.at);
      if(notes)lines.push(...notes);
      need(!stmt.attrs.length,"statement attributes");
      if(stmt.kind==="item"){
        const c=shape(stmt.row,"const @name:usize=16;");
        need(c,"local item");
        const name=bind(env,c.name,{kind:num,code:"",size:16});
        lines.push("const "+name+": usize = 16;");
      }else if(stmt.kind==="let"){
        need(!stmt.otherwise&&!stmt.annotation&&stmt.value,"local");
        const v=this.read(stmt.value,env);
        if(v.kind==="split"){
          const pair=shape(stmt.pattern,"(@a,@b)");
          need(pair&&pair.a!==pair.b,"chunk pair");
          const whole=bind(env,pair.a,{kind:"chunks",code:""}),tail=bind(env,pair.b,{kind:"bytes",code:""});
          lines.push("const ["+whole+", "+tail+"] = "+v.code+";");
        }else{
          const mutable=stmt.pattern[0]==="mut";
          need(v.kind!=="unit"&&stmt.pattern.length===1+Number(mutable),"local name");
          const name=bind(env,stmt.pattern.at(-1)!,{...v,mutable,size:mutable?undefined:v.size});
          lines.push((mutable?"let ":"const ")+name+" = "+v.code+";");
        }
      }else{
        const x=stmt.value;
        if(x.kind==="if"){
          const condition=typed(this.read(x.test,env),bool);
          lines.push("if ("+condition+") "+this.block(x.yes,env)+(x.no?" else "+this.block(x.no,env):""));
        }else if(x.kind==="loop"){
          need(!x.label&&x.input,"loop");
          const input=this.read(x.input,env);
          if(x.op==="while")lines.push("while ("+typed(input,bool)+") "+this.block(x.body,env));
          else{
            const pair=x.pattern&&shape(x.pattern,"(@index,@item)");
            need(x.op==="for"&&pair&&pair.index!==pair.item,"enumeration");
            const loop=new Map(env);
            const i=bind(loop,pair.index,{kind:num,code:""}),v=bind(loop,pair.item,{kind:"chunk",code:""});
            // Distinct fields keep the index and the byte view separate in
            // a larger native program, even if the loop bindings are renamed.
            const index=i==="chunk_index"?i:"chunk_index: "+i;
            const chunk=v==="chunk"?v:"chunk: "+v;
            lines.push("for (const {"+index+", "+chunk+"} of "+typed(input,"enumerate")+") "+this.block(x.body,loop));
          }
        }else{
          const effect=this.read(x,env);
          need(effect.kind==="unit"||stmt.semi&&effect.kind===num&&x.kind==="call","discarded result");
          lines.push(effect.code+";");
        }
      }
    }
    return lines.join("\n");
  }
  translate(tokens:Row,src:string,lines:string,chars:string){
    const stmts=new BodyReader(tokens).read();
    for(const arch of this.arch){
      const use=stmts.shift();
      need(use?.kind==="item"&&use.row.join("")==="usestd::arch::"+arch+"::*;","architecture import");
      if(this.arch.length>1)
        need(use.attrs.length===1&&use.attrs[0].join("")==='cfg(target_arch="'+arch+'")',"architecture cfg");
      else need(!use.attrs.length,"unexpected import guard");
    }
    const env:Scope=new Map();
    bind(env,src,{kind:"str",code:""});
    bind(env,lines,{kind:"lines",code:""});
    bind(env,chars,{kind:"chars",code:""});
    need(env.size===3,"duplicate argument");
    return this.emit(stmts,env);
  }
}
