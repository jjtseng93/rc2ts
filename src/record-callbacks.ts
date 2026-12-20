// Expand an in-method macro in its lexical scope. Each match produces a
// sequence of calls for each input variant. Preserve repeated callbacks,
// the position of self, and the order of consecutive invocations.
import {functionHeader,type Row} from "./item-syntax";
import {expandImports,importRules} from "./macro-imports";
import {memberName,typeName} from "./record-fields";
import {shape} from "./record-repetitions";
import {groupEnd,identifierToken} from "./rust";

type Arm={keys:string[];visits:string[];fallback:boolean};

function calls(row:Row,cb:string,known:Set<string>,binding?:string){
  const out:string[]=[];
  for(let i=0;i<row.length;){
    if(row[i]!==cb||row[i+1]!=="(")throw SyntaxError("expected callback "+cb);
    const end=groupEnd(row,i+1);
    const arg=row.slice(i+2,end-1);
    if(arg.length===1&&(arg[0]==="self"||arg[0]===binding))out.push("self");
    else if(arg.length===3&&arg[0]==="Self"&&arg[1]==="::"&&known.has(arg[2]))out.push(arg[2]);
    else throw SyntaxError("invalid callback argument "+arg.join(" "));
    i=end;
    if(i<row.length&&row[i++]!==";")throw SyntaxError("unexpected callback expression");
  }
  return out;
}

function branches(row:Row,cb:string,known:Set<string>){
  if(row[0]!=="match"||row[1]!=="self"||row[2]!=="{"||groupEnd(row,2)!==row.length)
    throw SyntaxError("expected a receiver match in the local macro");
  const seen=new Set<string>(),arms:Arm[]=[];
  for(let i=3;i<row.length-1;){
    const keys:string[]=[];
    let binding:string|undefined;
    const fallback=row[i]!=="Self";
    if(fallback){
      const id=row[i++];
      if(id!=="_"){
        if(!identifierToken(id)||id===cb||id==="self"||known.has(id))throw SyntaxError("invalid fallback binding "+id);
        binding=id;
      }
    }else{
      for(;;){
        if(row[i++]!=="Self"||row[i++]!=="::")throw SyntaxError("invalid callback pattern");
        const key=memberName(row[i++]);
        if(!known.has(key)||seen.has(key))throw SyntaxError("unknown or repeated callback variant "+key);
        keys.push(key);
        seen.add(key);
        if(row[i]!=="|")break;
        i++;
      }
    }
    if(row[i++]!=="=>")throw SyntaxError("expected callback match arm");
    let expr:Row;
    if(row[i]==="{"){
      const stop=groupEnd(row,i);
      expr=row.slice(i+1,stop-1);
      i=stop;
    }else{
      if(row[i]!==cb||row[i+1]!=="(")throw SyntaxError("unexpected callback arm");
      const stop=groupEnd(row,i+1);
      expr=row.slice(i,stop);
      i=stop;
      if(i<row.length-1&&row[i]!==",")throw SyntaxError("unterminated callback arm");
    }
    if(row[i]===",")i++;
    if(fallback&&i!==row.length-1)throw SyntaxError("unreachable callback arm");
    arms.push({keys,visits:calls(expr,cb,known,binding),fallback});
  }
  if(!arms.at(-1)?.fallback&&seen.size!==known.size)throw SyntaxError("non-exhaustive callback match");
  return arms;
}

export function callbacks(row:Row,payload:string,variants:string[]){
  const h=functionHeader(row,0);
  if(!h||h.params.length!==2||h.params[0].join("")!=="self"||h.result.length||
     h.generics.length||h.predicates.length||row[h.body]!=="{"||groupEnd(row,h.body)!==row.length)
    throw SyntaxError("expected a callback method");
  const param=shape(h.params[1],"mut @cb: impl FnMut(@type)",{type:payload});
  if(!param)throw SyntaxError("invalid callback parameter");
  const cb=typeName(param.cb);
  const body=row.slice(h.body+1,-1),start=body.indexOf("macro_rules");
  const known=new Set(variants);
  if(start<0||start>0&&body[start-1]!==";"||body[start+1]!=="!"||body[start+3]!=="{"||!known.size||known.size!==variants.length)
    throw SyntaxError("missing local callback rule");
  const prefix=calls(body.slice(0,start),cb,known);
  const local=typeName(body[start+2]);
  const end=groupEnd(body,start+3);
  const rules=importRules(body.slice(start+4,end-1),true);
  if(!rules.length)throw SyntaxError("malformed callback macro");
  const passes:{input:Row;arms:Arm[]}[]=[];
  for(let i=end;i<body.length;){
    if(body[i]!==local||body[i+1]!=="!"||body[i+2]!=="{")throw SyntaxError("expected local invocation of "+local);
    const next=groupEnd(body,i+2),input=body.slice(i+3,next-1);
    const expanded=expandImports(rules,input);
    if(!expanded)throw SyntaxError("unmatched callback rule");
    passes.push({input,arms:branches(expanded,cb,known)});
    i=next;
  }
  if(!passes.length)throw SyntaxError("unused callback rule");
  const visits=new Map<string,string[]>();
  for(const key of variants){
    const steps=prefix.slice();
    for(const {arms} of passes)steps.push(...arms.find(a=>a.fallback||a.keys.includes(key))!.visits);
    visits.set(key,steps.map(v=>v==="self"?key:v));
  }
  // Each repetition can bind a different row shape. Keep its original
  // names when the number of positions identifies just one repetition.
  const captures:Row[]=[];
  if(rules.length===1){
    const pattern=rules[0].pattern;
    for(let i=0;i<pattern.length;i++){
      if(pattern[i]!=="$"||pattern[i+1]!=="(")continue;
      const end=groupEnd(pattern,i+1);
      captures.push(pattern.slice(i+2,end-1).filter((_,j,t)=>t[j-1]==="$"&&t[j+1]===":"&&t[j+2]==="ident"));
      i=end-1;
    }
  }
  return {name:h.name,cb,local,passes,prefix,visits,captures};
}

// Factor repeated call sequences by position in a row of macro arguments.
// This is safe only when the rows are disjoint and all references stay
// inside their row. A value outside the table must visit just itself.
export type VisitGroup={positions:number[][];rows:string[][]};
export function visitGroups(program:ReturnType<typeof callbacks>){
  const groups=new Map<string,VisitGroup>(),seen=new Set<string>();
  for(const {input} of program.passes){
    let row:string[]=[];
    for(const token of [...input,","]){
      if(token===":")continue;
      if(token!==","&&token!==";"){
        if(!program.visits.has(token)||seen.has(token))throw SyntaxError("unknown or repeated group member "+token);
        seen.add(token);
        row.push(token);
        continue;
      }
      if(!row.length)continue;
      const positions=row.map(key=>program.visits.get(key)!.map(dst=>{
        const i=row.indexOf(dst);
        if(i<0)throw SyntaxError("cross-row callback "+dst);
        return i;
      }));
      const id=JSON.stringify(positions);
      let group=groups.get(id);
      if(!group)groups.set(id,group={positions,rows:[]});
      group.rows.push(row);
      row=[];
    }
  }
  for(const [key,steps] of program.visits){
    if(!seen.has(key)&&(steps.length!==1||steps[0]!==key))
      throw SyntaxError("nontrivial unlisted callback "+key);
  }
  return [...groups.values()];
}
