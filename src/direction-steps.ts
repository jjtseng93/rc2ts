// Visit statements in source order. The callback interface is checked in
// directionInputs, including whether a call receives a statement or terminator.
import {incoming,outgoing} from "./direction-edges";
import {indent} from "./record-code";
import {shape,type Capture} from "./record-repetitions";
import {statements} from "./visitor-syntax";
import {substitute} from "./visitor-walker";

export function effectSteps(row:string[],names:Capture,visiting:boolean,scope?:"statement"|"predecessor"){
  const n={...names};
  const code=(s:string)=>substitute(s,n);
  const lines:string[]=[];
  for(const {head,block,kind,otherwise} of statements(row)){
    if(otherwise)throw SyntaxError("unsupported conditional");
    const match=(pattern:string)=>{
      const q=shape(head,pattern,{...n});
      if(!q)return false;
      Object.assign(n,q);
      return true;
    };
    if(kind==="for"&&block&&!scope){
      const enumerate="(@offset,@statement)in @entryArg.@statements.iter().enumerate()";
      const reverse=match(enumerate+".rev()");
      if(reverse||match(enumerate)){
        const header=reverse?"let @offset = @statements.length - 1; @offset >= 0; @offset--":
          "let @offset = 0; @offset < @statements.length; @offset++";
        const body=effectSteps(block,n,visiting,"statement");
        lines.push(code("let @statements = @entryArg.@statements;"),code("for ("+header+") {"),
          indent(code("let @statement = @statements[@offset];")+"\n"+body),"}");
      }else if(!visiting&&n.exit&&match("@pred in @body.@blocks.predecessors()[@block].iter().copied()")){
        names.blocks=n.blocks;
        const body=effectSteps(block,n,false,"predecessor");
        lines.push(code("for (let @pred of @body.@blocks.predecessors().at(@block)) {"),indent(body),"}");
      }else throw SyntaxError("unsupported effect iterator");
      continue;
    }
    if(kind==="match"&&block&&!visiting){
      if(!scope&&n.edges&&n.exit&&match("@edges"))lines.push(outgoing(block,n));
      else if(scope==="predecessor"&&match("@body[@pred].@header.edges()"))lines.push(incoming(block,n));
      else throw SyntaxError("unsupported edge input");
      continue;
    }
    if(kind==="let"&&!scope&&match("let @term=&@entryArg.@header")){
      lines.push(code("let @term = @entryArg.@header;"));
    }else if(kind==="let"&&!scope&&match("let @loc=@location{@block,@offset:@entryArg.@statements.len()}")){
      lines.push(code("let @loc = { @block, @offset: @entryArg.@statements.length };"));
    }else if(kind==="let"&&scope==="statement"&&match("let @loc=@location{@block,@offset}")){
      lines.push(code("let @loc = { @block, @offset };"));
    }else if(kind==="let"&&!visiting&&!scope&&n.term&&n.loc&&
             match("let @edges=@analysis.get_terminator_edges(@state,@term,@loc)")){
      lines.push(code("let @edges = @analysis.get_terminator_edges(@state, @term, @loc);"));
    }else if(kind==="let"&&!visiting&&!scope&&match("let @exit=@state")){
      lines.push(code("let @exit = @state;"));
    }else if(kind==="expression"&&visiting&&!scope&&match("@vis.visit_block_exit(@state,@block)")){
      lines.push(code("@vis.visit_block_exit(@state, @block);"));
    }else{
      const input=scope==="statement"?"statement":"terminator",arg=scope==="statement"?"@statement":"@term";
      const pattern="(@state,"+arg+",@loc)";
      const local=shape(head,"@receiver.@hook"+pattern,{...n});
      const prefix=local?.receiver===n.analysis?"apply":visiting&&local?.receiver===n.vis?"visit_after":"";
      if(!prefix||!local||kind!=="expression"||!n.loc||!n[arg.slice(1)]||
        !["early","primary"].some(stage=>local.hook===[prefix,stage,input,"effect"].join("_")))
        throw SyntaxError("unsupported effect callback "+head.join(""));
      lines.push(substitute("@receiver.@hook(@state, "+arg+", @loc);",local));
    }
  }
  if(!scope)for(const key of ["header","statements","blocks"])if(n[key])names[key]=n[key];
  return lines.join("\n");
}
