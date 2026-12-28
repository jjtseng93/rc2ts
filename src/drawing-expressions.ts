// A typed subset of graph-building expressions. Calls can target any
// local function of a checked signature, irrespective of definition order.
import {parts,type Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {stringToken} from "./record-code";
import {pathAt,typeName} from "./record-fields";
import {need} from "./traversal-model";
import {outside} from "./visitor-syntax";

type Value={type:string;code:string;mut?:boolean};
type Env=Map<string,Value>;
type Fn={args:Row;result:string};
const val=(type:string,code:string):Value=>({type,code});
const fields=new Map([
  ["Body.source","Source"],["Body.basic_blocks","Blocks"],["Data.is_cleanup","bool"],
  ["Data.terminator","Terminator"],["Data.statements","Statements"],["Terminator.kind","Kind"],
  ["TyCtxt.sess","Session"],["Session.opts","Options"],["Options.unstable_opts","Settings"],
  ["DefId.krate","Index"],["DefId.index","Index"],
]);
const accessors=new Map([
  ["Source.def_id","DefId"],["Terminator.successors","Targets"],["Kind.fmt_successor_labels","Labels"],
]);
export function expect(v:Value,type:string){
  need(v.type===type,"expected "+type+", got "+v.type);
  return v.code;
}

export class Drawing {
  readonly options=new Set<string>();
  readonly functions=new Map<string,Fn>([
    ["Graph.new",{args:["String","Vec<Node>","Vec<Edge>"],result:"Graph"}],
    ["Node.new",{args:["Vec<String>","String","String","NodeStyle"],result:"Node"}],
    ["Edge.new",{args:["String","String","String"],result:"Edge"}],
  ]);
  bind(env:Env,name:string,value:Value){
    need(!env.has(name)&&!this.functions.has(name)&&!["Node","Edge","Graph","NodeStyle","FmtBuf","zip_labels",
      "enumerated_rows","Array","String","Vec","Default","Some","format"].includes(name),"shadowed name "+name);
    env.set(typeName(name),value);
  }
  private formatted(args:Row[],env:Env){
    const pattern=args.length===0||args[0].length!==1?undefined:stringToken(args[0][0]);
    need(pattern!==undefined,"expected format string");
    let i=1,offset=0;
    const chunks:Row=[];
    for(const m of pattern.matchAll(/\{([a-zA-Z_0-9]*)(:\?)?\}/g)){
      const text=pattern.slice(offset,m.index);
      need(!/[{}]/.test(text),"unsupported format specifier");
      if(text||!chunks.length)chunks.push(JSON.stringify(text));
      const arg=m[1]?[m[1]]:args[i++];
      need(arg,"missing format argument");
      const v=this.expr(arg,env);
      if(m[2])chunks.push("FmtBuf.debug("+expect(v,"Statement")+")");
      else{
        need(["usize","String"].includes(v.type),"unsupported display");
        chunks.push(v.code);
      }
      offset=m.index!+m[0].length;
    }
    const tail=pattern.slice(offset);
    need(i===args.length&&!/[{}]/.test(tail),"unused format argument");
    if(tail||!chunks.length)chunks.push(JSON.stringify(tail));
    return val("String","("+chunks.join(" + ")+")");
  }
  private start(c:MethodSyntax,env:Env):Value{
    if(c.accept("&")){need(env.has(c.peek()),"expected shared drawing input");return this.start(c,env);}
    if(c.accept("if")){
      const row=c.rest(),i=outside(row,"{");
      const test=expect(this.expr(row.slice(0,i),env),"bool");
      for(let j=0;j<i;j++)c.take();
      const yes=this.block(c.group("{"),new Map(env));
      c.need("else");
      const no=this.block(c.group("{"),new Map(env));
      return val(yes.type,"("+test+" ? "+yes.code+" : "+expect(no,yes.type)+")");
    }
    if(c.peek()==="("){
      const args=parts(c.group("("),true).map(r=>this.expr(r,env));
      need(args.length===2&&args.every(v=>v.type==="String"),"unsupported tuple");
      return val("pair","["+args.map(v=>v.code).join(", ")+"] as const");
    }
    const literal=stringToken(c.peek());
    if(literal!==undefined){c.take();return val("String",JSON.stringify(literal));}
    const {path,end}=pathAt(c.rest());
    for(let i=0;i<end;i++)c.take();
    const key=path.join(".");
    if(key==="format"&&c.accept("!"))return this.formatted(parts(c.group("("),true),env);
    if(key==="NodeStyle"&&c.peek()==="{"){
      const f=new MethodSyntax(c.group("{"));
      f.need("title_bg",":","Some");
      const color=expect(this.expr(f.group("("),env),"String");
      f.need(",","..","Default","::","default","(",")");
      f.done();
      return val(key,"NodeStyle.default().with_title_bg("+color+")");
    }
    if(c.peek()==="("){
      const args=parts(c.group("("),true);
      if(key==="String.new"&&!args.length)return val("buffer","FmtBuf.new()");
      if(key==="Vec.new"&&!args.length)return val("Vec<Edge>","[]");
      const fn=this.functions.get(key);
      need(fn&&args.length===fn.args.length,"unverified drawing call "+key);
      const values=args.map((r,i)=>expect(this.expr(r,env),fn.args[i]));
      return val(fn.result,key+"("+values.join(", ")+")");
    }
    const v=env.get(key);
    need(v,"missing drawing variable "+key);
    return v;
  }
  private block(row:Row,env:Env):Value{
    const i=outside(row,";");
    if(i===row.length)return this.expr(row,env);
    need(i>3&&row[0]==="let"&&row[2]==="=","expected scalar binding");
    const v=this.expr(row.slice(3,i),env);
    need(v.type==="String"&&!v.mut,"unsupported branch local");
    this.bind(env,row[1],val(v.type,row[1]));
    const out=this.block(row.slice(i+1),env);
    return val(out.type,"(() => { let "+row[1]+" = "+v.code+"; return "+out.code+"; })()");
  }
  expr(row:Row,env:Env):Value{
    const c=new MethodSyntax(row);
    let v=this.start(c,env);
    while(c.peek()){
      if(c.peek()==="["){
        const index=expect(this.expr(c.group("["),env),"BasicBlock");
        v=val("Data",expect(v,"Body")+".basic_blocks.at("+index+")");
        continue;
      }
      c.need(".");
      const key=c.take(),op=v.type+"."+key,code=v.code+"."+key;
      if(c.peek()!=="("){
        let type=fields.get(op);
        if(v.type==="Settings"){this.options.add(typeName(key));type="bool";}
        need(type,"unknown graph field "+op);
        v=val(type,code);
      }else v=this.call(v,op,code,c.group("("),env);
    }
    return v;
  }
  private call(v:Value,op:string,code:string,args:Row,env:Env){
    if(!args.length){
      const type=accessors.get(op);
      if(type)return val(type,code+"()");
      if(op==="Index.index"||op==="BasicBlock.index")return val("usize",v.code);
      if(op==="String.to_string"||op==="String.to_owned")return v;
      if(op==="Blocks.iter_enumerated")return val("BlocksIter","enumerated_rows("+v.code+")");
      if(op==="Statements.iter")return val("StmtsIter",code+"()");
      if(op==="MappedNodes.collect")return val("Vec<Node>",v.code);
      if(op==="MappedStrings.collect")return val("Vec<String>",v.code);
      if(op==="written.unwrap")return val("unit",v.code);
    }
    if(op==="Kind.fmt_head"){
      const out=env.get(args[2]);
      need(args.length===3&&args[0]==="&"&&args[1]==="mut"&&out?.mut&&out.type==="buffer","mutable writer");
      return val("written",out.code+".unwrap("+code+"("+out.code+"))");
    }
    if(op==="Vec<String>.push"||op==="Vec<Edge>.push"){
      need(v.mut,"immutable vector");
      const arg=this.expr(args,env),ty=op==="Vec<String>.push"?"String":"Edge";
      return val("unit",code+"("+(ty==="String"&&arg.type==="buffer"?arg.code+".finish()":expect(arg,ty))+")");
    }
    if(op==="Targets.zip")return val("Edges","zip_labels("+v.code+", "+expect(this.expr(args,env),"Labels")+")");
    if(op==="BlocksIter.map"||op==="StmtsIter.map"){
      const nested=new Map(env),arg=new MethodSyntax(args);
      arg.need("|");
      const nodes=op==="BlocksIter.map";
      let name:string;
      if(nodes){
        arg.need("(");
        name=arg.take();
        arg.need(",","_",")");
      }else name=arg.take();
      arg.need("|");
      this.bind(nested,name,val(nodes?"BasicBlock":"Statement",name));
      const expr=expect(this.expr(arg.rest(),nested),nodes?"Node":"String");
      if(nodes)return val("MappedNodes",v.code+".map("+name+" => "+expr+")");
      return val("MappedStrings","FmtBuf.list("+v.code+", "+name+" => "+expr+")");
    }
    throw SyntaxError("unsupported drawing operation "+op);
  }
}
