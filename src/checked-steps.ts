// Translate the typed MIR construction language shared by small instrumentation
// callbacks. Bind shadowed identifiers only after translating the initializer.
import {inside,read} from "./choice-head";
import {parts,type Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {arms,until} from "./query-patterns";
import {indent} from "./record-code";
import {typeName} from "./record-fields";
import {need} from "./traversal-model";

type Step={code:string,k:string};
type Bindings=Map<string,Step>;
const paths:Record<string,string>={
  "CastKind.PtrToPtr":"cast","CastKind.Transmute":"cast",
  "BinOp.Ne":"binary","BinOp.Eq":"binary","BinOp.Sub":"binary","BinOp.BitAnd":"binary",
  "UnOp.Not":"unary","LangItem.SizeOf":"lang","LangItem.AlignOf":"lang",
  "AssertKind.NullPointerDereference":"assert","AssertKind.NullReferenceConstructed":"assert",
  "tcx.types.bool":"type","tcx.types.usize":"type","tcx.types.unit":"type",
  "source_info.span":"span","tcx":"ctx","source_info":"info","None":"none","true":"bool","false":"bool",
};
const calls:Record<string,[string,string]>={
  "Ty.new_imm_ptr":["ctx,type","type"],
  "Operand.Copy":["place","operand"],"Operand.Constant":["const_operand","constant"],
  "Operand.unevaluated_constant":["ctx,def,args,span","constant"],
  "tcx.require_lang_item":["lang,span","def"],"tcx.mk_args":["slice","args"],
  "Scalar.from_target_usize":["u64,&ctx","scalar"],"ConstValue.Scalar":["scalar","value"],
  "ConstValue.from_target_usize":["u64,&ctx","value"],
  "Const.Val":["value,type","const"],"Const.from_bool":["ctx,bool","const"],
  "Rvalue.Cast":["cast,operand,type","rvalue"],"Rvalue.BinaryOp":["binary,pair","rvalue"],
  "Rvalue.UnaryOp":["unary,operand","rvalue"],"StatementKind.Assign":["write","assign"],
  "Statement.new":["info,assign","statement"],"LocalDecl.with_source_info":["type,info","decl"],
  "local_decls.push":["decl","index"],"stmts.push":["statement","void"],
};

export function checkedSteps(row:Row,context:string,notes:(level:number,...ts:string[])=>string){
  const names=new Set([...Object.keys(paths),...Object.keys(calls)].map(s=>s.split(".")[0]));
  for(const k of ["pointer","pointee_ty",context,"AssertKind","Align","ConstOperand","Place","Pair","into","self","crate"])names.add(k);
  function bind(env:Bindings,key:string,k:string){
    let id=typeName(key);
    need(id===key&&!key.startsWith("$"),"invalid MIR initializer");
    while(names.has(id))id+="$";
    names.add(id);env.set(key,{code:id,k});
    return id;
  }
  function expr(env:Bindings,row:Row):Step{
    const c=new MethodSyntax(row),go=(ts:Row)=>expr(env,ts);
    let s:Step;
    if(c.accept("&")){
      const v=go(c.rest());
      return {code:v.code,k:v.k==="array"?"slice":"&"+v.k};
    }
    if(c.peek()==="["){
      const values=parts(c.group("[")).map(go);
      need(values.length===1&&values[0].k==="arg","type argument");
      s={k:"array",code:"["+values[0].code+"]"};
    }else if(c.peek()==="("){
      const pair=parts(c.group("(")).map(go);
      need(pair.length===2,"MIR pair");
      const [left,right]=pair,types=left.k+","+right.k;
      const k=types==="place,rvalue"?"write":types==="operand,assert"||types==="constant,assert"?"result":
        /^(operand|constant),(operand|constant)$/.test(types)?"pair":undefined;
      need(k,"unexpected pair "+types);
      s={k,code:k==="write"?"new Pair("+left.code+", "+right.code+")":"["+left.code+", "+right.code+"]"};
    }else{
      let key=c.take();
      while(c.accept("::"))key+="."+c.take();
      if(key==="tcx"||key==="local_decls"||key==="stmts"||key==="source_info")
        while(c.accept("."))key+="."+c.take();
      if(c.peek()==="("){
        const args=parts(c.group("(")).map(go);
        const values=args.map(x=>x.code);
        if(key==="Box.new"){
          need(args.length===1,"box constructor");
          s=args[0];
        }else{
          const rule=calls[key];
          need(rule&&args.map(x=>x.k==="constant"?"operand":x.k).join()===rule[0],"invalid constructor "+key);
          const path=key==="Operand.unevaluated_constant"?"tcx."+key:key;
          s={k:rule[1],code:path+"("+values.join(", ")+")"};
        }
      }else if(c.peek()==="{"){
        const fields=c.group("{");
        if(key==="ConstOperand"){
          const a=read(fields,"span: source_info.span,user_ty: None,const_:@@@value,");
          const v=go(a.value);
          need(v.k==="const","expected constant");
          s={k:"const_operand",code:"{span:source_info.span, user_ty:None, const_:"+v.code+"}"};
        }else{
          need(key==="AssertKind.MisalignedPointerDereference","unknown assert descriptor");
          const a=read(fields,"required:@@@required,found:@@@found,");
          const left=go(a.required),right=go(a.found);
          need(left.k==="constant"&&right.k==="operand","invalid alignment operands");
          s={k:"assert",code:key+"({required:"+left.code+", found:"+right.code+"})"};
        }
      }else if(/^\d+$/.test(key)){
        need(BigInt(key)<=0xffff_ffff_ffff_ffffn,"literal overflow");
        s={code:key+"n",k:"u64"};
      }else if(env.has(key))s=env.get(key)!;
      else {
        need(Object.hasOwn(paths,key),"unknown MIR initializer "+key);
        s={code:key,k:paths[key]};
      }
    }
    if(c.accept(".")){
      const fn=c.take();c.need("(",")");
      if(fn==="into"&&s.k==="index")s={k:"place",code:"Place.from<tcx>("+s.code+")"};
      else if(fn==="into"&&s.k==="type")s={k:"arg",code:"into("+s.code+")"};
      else if(fn==="clone"&&s.k==="constant")s={...s,code:s.code+".clone()"};
      else if(fn==="bytes"&&s.k==="align"){
        c.need("-","1");s={k:"u64",code:s.code+".bytes() - 1n"};
      }else throw SyntaxError("unsupported conversion "+fn);
    }
    c.done();return s;
  }
  function block(tokens:Row,env:Bindings,level:number,tail:"check"|"result"|"unit"){
    const c=new MethodSyntax(tokens),out:string[]=[];
    const note=(...ts:string[])=>notes(0,...ts).trimEnd();
    while(c.peek()){
      if(c.accept("let")){
        if(c.peek()==="("){
          const ids=read(c.group("("),"@cond,@failure");
          out.push(note("let","("));
          c.need("=","match",context);
          const [special,rest,...extra]=arms(c.group("{"));
          need(special&&rest&&!extra.length&&rest.patterns.length===1&&rest.patterns[0].join("")==="_","unsupported predicate");
          const cases=special.patterns.map(p=>{
            const a=read(p,"PlaceContext::@kind(@group::@name)");
            const [k,g,v]=[a.kind[0],a.group[0],a.name[0]];
            need(g===k+"Context"&&(k==="NonMutatingUse"&&v==="SharedBorrow"||k==="MutatingUse"&&v==="Borrow"),"unknown context");
            return context+'.tag==="'+k+'" && '+context+".data==="+g+"."+v;
          });
          need(cases.length===2&&new Set(cases).size===2,"incomplete borrow");
          c.need(";");
          const yes=block(special.body,new Map(env),level+2,"result");
          const no=block(rest.body,new Map(env),level+2,"result");
          out.push("let ["+bind(env,ids.cond[0],"operand")+", "+bind(env,ids.failure[0],"assert")+"] = (()=>{\n"+
            indent("if ("+cases.join(" ||\n    ")+") {\n"+indent(yes)+"\n} else {\n"+indent(no)+"\n}")+"\n})();");
        }else{
          const id=c.take();
          out.push(note("let",id));
          c.need("=");
          const value=expr(env,until(c,";"));c.need(";");
          need(value.k!=="void"&&value.k!=="result","invalid declaration");
          out.push("let "+bind(env,id,value.k)+" = "+value.code+";");
        }
      }else if(c.accept("if","let")){
        const id=c.take();out.push(note("if","let"));
        c.need("=","tcx",".","sess",".","target",".","max_reliable_alignment","(",")","&&",id,"<","Align","::","MAX");
        const local=new Map(env),name=bind(local,id,"align");
        out.push("let "+name+" = tcx.sess.target.max_reliable_alignment();",
          "if ("+name+".bytes() < Align.MAX.bytes()) {\n"+indent(block(c.group("{"),local,level+1,"unit"))+"\n}");
      }else if(c.peek()==="stmts"){
        out.push(note("stmts",".","push"));
        const step=expr(env,until(c,";"));c.need(";");
        need(step.k==="void","MIR write");out.push(step.code+";");
      }else if(tail==="result"){
        const pair=expr(env,c.rest());
        need(pair.k==="result","borrow predicate result");
        out.push("return "+pair.code+" as const;");
        return out.filter(Boolean).join("\n");
      }else{
        need(tail==="check","missing pointer check");
        out.push(note("PointerCheck","{"));
        const a=read(c.rest(),"PointerCheck @@fields"),r=read(inside(a.fields),"cond:@@@cond,assert_kind:@@@assert"+(a.fields.at(-2)===","?",":""));
        const cond=expr(env,r.cond),failure=expr(env,r.assert);
        need(cond.k==="operand"&&failure.k==="assert","check result");
        out.push("return {cond:"+cond.code+", assert_kind:"+failure.code+"};");
        return out.filter(Boolean).join("\n");
      }
    }
    need(tail==="unit","missing tail");
    return out.filter(Boolean).join("\n");
  }
  return block(row,new Map([["pointer",{code:"pointer",k:"place"}],["pointee_ty",{code:"pointee_ty",k:"type"}]]),0,"check");
}
