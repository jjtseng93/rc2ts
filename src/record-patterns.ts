import {parts,type Row} from "./item-syntax";
import {indent,stringToken} from "./record-code";
import {memberName,pathAt} from "./record-fields";
import type {RecordFunctions} from "./record-functions";
import {derives,orderedKey,ref,sameType,underlying,type Payload} from "./record-schema";
import {groupEnd,identifierToken,tsName} from "./rust";

// Borrow a table and a cloneable sequence. The closure parameter shadows
// the outer variable in Rust, so resolve the captured bindings separately.
export function entryClosure(code:RecordFunctions,name:string,row:Row){
  const arg=memberName(row[1]);
  if(row[2]!=="|"||row[3]===arg||row[16]===arg||row[7]!==arg||
      row.slice(4,7).join(" ")!==". entry ("||row.slice(8,16).join(" ")!==") . or_default ( ) . extend ("||
      row.slice(17).join(" ")!==". clone ( ) )")
    throw SyntaxError("unsupported record closure");
  const map=code.place([row[3]]),items=code.locals.get(row[16]);
  const type=underlying(map.type);
  if(type.name!=="BTreeMap"||!(map.borrow||map.mutable)||!items?.iterator)
    throw SyntaxError("expected mutable map and cloneable iterator");
  const key=type.args[0],values=underlying(type.args[1]);
  if(values.name!=="Vec"||!sameType(values.args[0],items.type.args[0])||!orderedKey(key,true))
    throw SyntaxError("expected ordered key and matching vector");
  const id=tsName(name),param=tsName(arg);
  code.locals.set(name,{type:ref("void"),input:key,code:id});
  return "const "+id+" = ("+param+": "+code.type(key)+") => "+map.code+".entry("+param+
    ").or_default().extend("+items.code+".slice());";
}

export function equalityAssertion(code:RecordFunctions,row:Row){
  if(row[2]!=="("||groupEnd(row,2)!==row.length||!code.scope.prelude("assert_eq"))
    throw SyntaxError("unverified equality macro");
  const args=parts(row.slice(3,-1),true);
  if(args.length!==2&&args.length!==3)throw SyntaxError("unsupported assertion operands");
  const message=args[2]?.length===1?stringToken(args[2][0]):undefined;
  if(args.length===3&&(message===undefined||/[{}]/.test(message)))throw SyntaxError("expected plain assertion message");
  const left=code.expr(args[0]);
  const string=sameType(underlying(left.type),ref("Cow",[ref("str")]))||sameType(left.type,ref("str"));
  const right=code.expr(args[1],string?ref("str"):left.type);
  const def=underlying(left.type).def;
  const scalar=!def&&/^(?:bool|[ui](?:8|16|32|64))$/.test(left.type.name);
  if(!string&&!scalar&&(!def?.choices||!derives(def,"PartialEq")||[...def.choices.values()].some(v=>v.tuple||v.fields)))
    throw SyntaxError("expected unit enum equality");
  return code.use("assert_eq",true)+"("+left.code+", "+right.code+(message===undefined?"":", "+JSON.stringify(message))+");";
}

type Pattern={variant:Payload;tag:number;bindings:string[]};

// The translated discriminant is the variant's position in the original
// declaration. Never assign numbers from the order of the match arms.
export function matchStatement(code:RecordFunctions,row:Row){
  if(!identifierToken(row[1])||row[2]!=="{"||groupEnd(row,2)!==row.length)
    throw SyntaxError("unsupported record match");
  const value=code.expr([row[1]]),def=underlying(value.type).def;
  if(!def?.choices||!derives(def,"Copy"))throw SyntaxError("expected copyable enum");
  const names=[...def.choices.keys()],remaining=new Set(names);
  const lines:string[]=[];
  let i=3;
  while(i<row.length-1){
    const patterns:Pattern[]=[];
    do{
      if(row[i]==="|")i++;
      const {path,end}=pathAt(row,i);
      const name=path.at(-1)!,variant=def.choices.get(name);
      if(path.length<2||!variant||variant.fields||!remaining.delete(name)||code.binding(path.slice(0,-1))!==def)
        throw SyntaxError("invalid or duplicate variant pattern "+name);
      i=end;
      const bindings:string[]=[];
      if(variant.tuple){
        if(row[i]!=="(")throw SyntaxError("expected tuple pattern");
        const next=groupEnd(row,i);
        const args=parts(row.slice(i+1,next-1),true);
        if(!(args.length===1&&args[0].join("")==="..")){
          if(args.length!==variant.args.length)throw SyntaxError("invalid pattern arity");
          for(const arg of args){
            if(arg.length!==1)throw SyntaxError("expected simple match binding");
            bindings.push(arg[0]==="_"?"":memberName(arg[0]));
          }
        }
        i=next;
      }
      patterns.push({variant,tag:names.indexOf(name),bindings});
    }while(row[i]==="|");
    if(row[i++]!=="=>"||row[i]!=="{")throw SyntaxError("expected block match arm");
    const end=groupEnd(row,i),body=row.slice(i+1,end-1);
    i=end+(row[end]===","?1:0);
    if(patterns.length>1&&patterns.some(p=>p.bindings.some(Boolean)))
      throw SyntaxError("unsupported binding in or-pattern");
    if(!body.length)continue;
    if(patterns.some(p=>!p.variant.tuple))throw SyntaxError("expected tuple variant action");
    for(const p of patterns)lines.push("case "+p.tag+":");
    const outer=code.locals;
    code.locals=new Map(outer);
    try{
      const {bindings,variant}=patterns[0],fields:string[]=[];
      for(const [j,key] of bindings.entries()){
        if(!key)continue;
        if(code.locals.has(key))throw SyntaxError("ambiguous match binding "+key);
        const name=tsName(key);
        fields.push("v"+j+": "+name);
        code.locals.set(key,{type:variant.args[j],code:name});
      }
      const bind=fields.length?"const { "+fields.join(", ")+" } = "+value.code+";\n":"";
      const action=code.body(body);
      lines.push("{\n"+indent(bind+action+"\nbreak;")+"\n}");
    }finally{code.locals=outer;}
  }
  if(remaining.size||!lines.length)throw SyntaxError("incomplete or inactive enum match");
  const match="switch ("+value.code+".tag) {\n"+indent(lines.join("\n"))+"\n}";
  if(code.schema.orderedSlots(def)||![...def.choices.values()].some(v=>!v.tuple))return match;
  return 'if (typeof '+value.code+' !== "number") {\n'+indent(match)+"\n}";
}
