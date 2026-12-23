import {parts,type Row} from "./item-syntax";
import {importRules,expandImports,type Rule} from "./macro-imports";
import {indent} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {groupEnd} from "./rust";
import {readDirective,type Directives} from "./use";
import {WordBindings,WordBody,wordLiteral,type Term} from "./host-word-expr";

function block(row:Row,body:WordBody,macros?:Map<string,BlockMacro>){
  const lines:Row=[];
  for(let i=0;i<row.length;){
    if(row[i].startsWith("//")){lines.push(row[i++]);continue;}
    let end=i;
    while(end<row.length&&row[end]!==";")
      end=["(","[","{"].includes(row[end])?groupEnd(row,end):end+1;
    if(end===row.length)throw SyntaxError("expected a complete statement");
    const stmt=row.slice(i,end).filter(t=>{
      if(!t.startsWith("//"))return true;
      lines.push(t);return false;
    });
    const callee=stmt[1]==="!"&&macros?.get(stmt[0]);
    if(callee){
      if(stmt[2]!=="("||groupEnd(stmt,2)!==stmt.length)throw SyntaxError("unsupported macro call");
      lines.push(callee.call(body.env,stmt.slice(3,-1)));
    }else lines.push(body.statement(stmt));
    i=end+1;
  }
  if(!lines.length)throw SyntaxError("empty numeric block");
  for(const local of body.locals.keys()){
    if(body.env.imports.has(local))throw SyntaxError("shadowed numeric helper "+local);
  }
  return "{\n"+indent(lines.join("\n"))+"\n}";
}

// A single block arm over type names and simple integer literals can
// become one TS function. Restrict expr captures to literals so repeated
// references, skipped operands and changes of evaluation order stay pure.
export class BlockTemplate {
  readonly formals=new Map<string,string>();
  readonly body:Row=[];
  private readonly rule:Rule;
  code?:string;
  constructor(readonly name:string,tokens:Row){
    const clean=tokens.filter(t=>!t.startsWith("//")),rules=importRules(clean,true);
    if(rules.length!==1||importRules(clean,true,true).length)throw SyntaxError("unsupported block macro");
    const rule=this.rule=rules[0];
    for(const part of parts(rule.pattern)){
      if(part.length!==4||part[0]!=="$"||part[2]!==":"||!["ty","ident","expr","literal"].includes(part[3]))
        throw SyntaxError("expected simple macro parameters");
      const key=typeName(part[1]);
      if(this.formals.has(key))throw SyntaxError("duplicate macro parameter");
      this.formals.set(key,part[3]);
    }
    const row=rule.expansion;
    if(row[0]!=="{"||groupEnd(row,0)!==row.length)throw SyntaxError("expected a block expansion");
    for(const t of tokens)if(t.startsWith("//"))this.body.push(t);
    for(let i=1;i<row.length-1;i++){
      if(row[i]!=="$"){this.body.push(row[i]);continue;}
      const key=row[++i];
      if(!this.formals.has(key))throw SyntaxError("invalid macro variable");
      this.body.push("$"+key);
    }
  }
  match(args:Row){
    const params=parts(args,true);
    if(params.length!==this.formals.size||!expandImports([this.rule],args))
      throw SyntaxError("macro arguments do not match");
    return params;
  }
  render(code:string){
    if(this.code&&this.code!==code)throw SyntaxError("different numeric macro bodies");
    this.code=code;
  }
}

class BlockMacro extends BlockTemplate {
  call(env:WordBindings,args:Row){
    const params=this.match(args),locals=new Map<string,Term>(),signature:Row=[],values:Row=[];
    for(const [key,part] of this.formals){
      const row=params[values.length];
      const arg=part==="expr"||part==="literal"?wordLiteral(row):
        row.length===1?env.argument(row[0]):undefined;
      if(!arg||part==="ty"&&arg.kind!=="word")throw SyntaxError("incompatible macro argument");
      const id="$"+key;
      locals.set(id,{...arg,code:id});
      signature.push(id+": "+(arg.kind==="integer"?"bigint":env.use(arg.kind==="atomic"?"Atomic":"Word")));
      values.push(arg.code);
    }
    const code="function "+this.name+"("+signature.join(", ")+") "+block(this.body,new WordBody(env,locals));
    this.render(code);
    return this.name+"("+values.join(", ")+");";
  }
}

function render(tokens:Row,index:RecordIndex,cfg:ReadonlySet<string>){
  const d:Directives={uses:[],modules:[]},header:Row=[];
  let i=0;
  while(i<tokens.length){
    if(tokens[i].startsWith("//")){header.push(tokens[i++]);continue;}
    if(tokens[i]!=="use")break;
    i=readDirective(tokens,i,d);
  }
  if(!d.uses.length)return;
  const env=new WordBindings(index.scope,cfg,d.uses),macros=new Map<string,BlockMacro>();
  const output:(string|BlockMacro)[]=[];
  while(i<tokens.length){
    if(tokens[i].startsWith("//")){output.push(tokens[i++]);continue;}
    if(tokens[i]!=="macro_rules")break;
    if(tokens[i+1]!=="!"||tokens[i+3]!=="{")return;
    const end=groupEnd(tokens,i+3),name=typeName(tokens[i+2]);
    if(env.reserved.has(name)||env.imports.has(name)||["assert_eq","cfg_select"].includes(name))return;
    env.reserved.add(name);
    const macro=new BlockMacro(name,tokens.slice(i+4,end-1));
    macros.set(name,macro);
    output.push(macro,"");
    i=end;
  }
  if(tokens.slice(i,i+5).join(" ")!=="fn main ( ) {")return;
  const end=groupEnd(tokens,i+4);
  if(tokens.slice(end).some(t=>!t.startsWith("//")))return;
  output.push("function main() "+block(tokens.slice(i+5,end-1),new WordBody(env),macros));
  output.push(...tokens.slice(end),"","main();");
  if(env.imports.size!==env.used.size||[...macros.values()].some(m=>!m.code))return;
  const names=[...env.imports].map(([key,id])=>{
    const kind=["Word","Atomic","$const"].includes(id)?"type ":"";
    return kind+id+(id===key?"":" as "+key);
  });
  const imports='import { '+names.join(", ")+' } from "@rc2ts/host";';
  return [...header,imports,"",...output.map(t=>typeof t==="string"?t:t.code!),""].join("\n");
}

export function wordProgram(tokens:Row,index:()=>RecordIndex,cfg:ReadonlySet<string>){
  try{return render(tokens,index(),cfg);}
  catch(error){
    if(!(error instanceof SyntaxError))throw error;
  }
}
