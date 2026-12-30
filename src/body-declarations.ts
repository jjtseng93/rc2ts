// Keep the item grammar separate from both the signature resolver and
// the body emitter. An impl need not be adjacent to its receiver, and a
// method can mention an associated item defined later in the same block.
import {groupEnd,identifierName,identifierToken,itemEnd} from "./rust";
import {attributes,declaration,type Declaration} from "./record-index";
import {readDirective,visibility,type Directives,type Use,type Visibility} from "./use";
import {close,functionHeader,parametersAt,parts,type Row} from "./item-syntax";
import {BodyReader,type Expr,type Statement} from "./body-syntax";
import {readPatternParameter,type Pattern} from "./body-pattern";
import {parseBodyType,parseBodyBounds,parseBodyParam,parseBodyPredicate,
  type BodyType,type BodyParam,type BodyBound,type BodyPredicate} from "./body-type";

type Base=Declaration & {notes:Row;modifiers:Row};
export type BodyDeclarationOptions={
  signaturesOnly?:boolean;
  member?:(d:Declaration)=>boolean;
};
export type Generics={params:BodyParam[];predicates:BodyPredicate[]};
export type Field={attrs:Row[];name:string;vis:Visibility;type:BodyType;default?:Expr};
export type Shape={form:"unit"|"tuple"|"struct";fields:Field[]};
export type Case=Shape&{name:string;attrs:Row[];discriminant?:Expr};
export type Argument={attrs:Row[];pattern:Pattern;type:BodyType};
export type Receiver={kind:"shared"|"mut"|"owned";lifetime?:string;mutable:boolean;type?:BodyType};
export type FnItem=Base&Generics&{kind:"fn";name:string;receiver?:Receiver;
  args:Argument[];variadic:boolean;result?:BodyType;body?:Statement[]};
export type ImplItem=Base&Generics&{kind:"impl";self:BodyType;trait?:BodyType;negative:boolean;items:Item[]};
export type StructItem=Base&Generics&Shape&{kind:"struct"|"union";name:string};
export type EnumItem=Base&Generics&{kind:"enum";name:string;cases:Case[]};
export type TraitItem=Base&Generics&{kind:"trait";name:string;bounds:BodyBound[];items:Item[];alias?:boolean};
export type TypeItem=Base&Generics&{kind:"type";name:string;bounds:BodyBound[];target?:BodyType};
export type ConstItem=Base&{kind:"const"|"static";name:string;type:BodyType;init?:Expr;mutable:boolean};
export type Import=Base&{kind:"use";uses:Use[]};
export type Item=FnItem|ImplItem|EnumItem|StructItem|TraitItem|TypeItem|ConstItem|Import|
  Base&({kind:"mod";name:string;body?:Row}|{kind:"macro";name:string}|{kind:"extern";abi?:string;items:Item[]});

function requireGrammar(value:unknown,message:string):asserts value{
  if(!value)throw SyntaxError(message);
}
function nameAt(row:Row,i:number){
  requireGrammar(identifierToken(row[i]),"expected item name at "+row.slice(i,i+4).join(" "));
  return identifierName(row[i]);
}
function after(row:Row,i:number){
  const x=row[i];
  return x==="("||x==="["||x==="{"?groupEnd(row,i):x==="<"?close(row,i)+1:i+1;
}
function stop(row:Row,start:number,markers:Row){
  for(let i=start;i<row.length;i=after(row,i))if(markers.includes(row[i]))return i;
  return row.length;
}
function generics(row:Row,start:number){
  const {params,end}=parametersAt(row,start);
  return {params:params.map(parseBodyParam),end};
}
function predicates(rest:Row){
  if(!rest.length)return [];
  requireGrammar(rest[0]==="where"&&rest.length>1,"expected where, found "+rest.slice(0,6).join(" "));
  return parts(rest.slice(1)).map(parseBodyPredicate);
}
function bounds(row:Row){
  if(!row.length)return [];
  requireGrammar(row[0]===":","expected trait bounds");
  return parseBodyBounds(row.slice(1));
}
function initializer(row:Row){
  const statements=new BodyReader(row).read();
  const s=statements[0];
  requireGrammar(statements.length===1&&s.kind==="expr"&&!s.semi&&s.end===row.length,"expected a single value");
  return s.value;
}

function receiver(row:Row):Receiver|undefined{
  let i=0;
  const borrow=row[i]==="&";
  if(borrow)i++;
  const lifetime=borrow&&row[i]==="'"?(i+=2,row[i-1]):undefined;
  const mutable=row[i]==="mut";
  if(mutable)i++;
  if(row[i++]!=="self")return;
  if(row.length!==i){
    if(borrow||row[i]!==":")throw SyntaxError("invalid receiver");
    return {kind:"owned",mutable,type:parseBodyType(row.slice(i+1))};
  }
  return {kind:borrow?mutable?"mut":"shared":"owned",lifetime,mutable};
}
function signature(base:Base,at:number,options:BodyDeclarationOptions):FnItem{
  const {row}=base,fn=functionHeader(row,at);
  requireGrammar(fn,"invalid function header "+row.slice(at,at+4).join(" "));
  const first=fn.params.length?receiver(fn.params[0]):undefined;
  const variadic=fn.params.at(-1)?.join("")==="...";
  const args=fn.params.slice(first?1:0,variadic?-1:undefined).map(r=>{
    const p=readPatternParameter(r);
    requireGrammar(p.annotation,"expected a typed parameter");
    return {attrs:p.attrs??[],pattern:p.pattern,type:parseBodyType(p.annotation)};
  });
  const result=fn.result.length?parseBodyType(fn.result):undefined;
  const body=options.signaturesOnly||row[fn.body]===";"?undefined:new BodyReader(row.slice(fn.body+1,-1)).read();
  return {...base,kind:"fn",name:nameAt(row,at+1),receiver:first,args,result,variadic,body,
    params:fn.generics.map(parseBodyParam),predicates:fn.predicates.map(parseBodyPredicate)};
}

function shape(row:Row):Shape{
  if(!row.length)return {form:"unit",fields:[]};
  const named=row[0]==="{";
  requireGrammar((named||row[0]==="(")&&groupEnd(row,0)===row.length,"expected fields");
  const seen=new Set<string>();
  const fields=parts(row.slice(1,-1)).map((field,i)=>{
    const a=attributes(field,0),v=visibility(field,a.end);
    const name=named?nameAt(field,v.end):String(i);
    if(seen.has(name)||named&&field[v.end+1]!==":")throw SyntaxError("invalid or duplicate field "+name);
    seen.add(name);
    const start=v.end+(named?2:0),end=stop(field,start,["="]);
    const type=parseBodyType(field.slice(start,end));
    const value=end<field.length?initializer(field.slice(end+1)):undefined;
    return {name,attrs:a.attrs,vis:v.scope,type,default:value};
  });
  return {form:named?"struct":"tuple",fields};
}
function variant(item:Row):Case{
  const {attrs,end}=attributes(item,0),name=nameAt(item,end);
  let i=end+1;
  const body=["(","{"].includes(item[i])?item.slice(i,i=groupEnd(item,i)):[];
  if(i<item.length&&item[i]!=="=")throw SyntaxError("unexpected enum member "+name);
  const discriminant=i<item.length?initializer(item.slice(i+1)):undefined;
  return {...shape(body),name,attrs,discriminant};
}
function indexInBody(row:Row,start:number){
  const i=stop(row,start,["{",";"]);
  requireGrammar(row[i]==="{"&&groupEnd(row,i)===row.length,"expected item body");
  return i;
}
function implementation(base:Base,at:number,options:BodyDeclarationOptions):ImplItem{
  const {row}=base,{params,end}=generics(row,at+1);
  const body=indexInBody(row,end),w=stop(row,end,["where","{"]);
  const k=stop(row,end,["for","where","{"]),negative=row[end]==="!";
  const trait=k<w?parseBodyType(row.slice(end+Number(negative),k)):undefined;
  requireGrammar(!negative||trait,"negative inherent impl");
  const self=parseBodyType(row.slice(trait?k+1:end,w));
  return {...base,kind:"impl",params,predicates:predicates(row.slice(w,body)),trait,self,negative,items:readItems(row.slice(body+1,-1),options,true)};
}

function definition(base:Base,at:number,options:BodyDeclarationOptions):Item{
  const {row}=base,kind=row[at],name=nameAt(row,at+1),{params,end}=generics(row,at+2);
  if(kind==="struct"||kind==="union"){
    if(row.at(-1)===";"){
      const next=row[end]==="("?groupEnd(row,end):end;
      return {...base,kind,name,params,predicates:predicates(row.slice(next,-1)),...shape(row.slice(end,next))};
    }
    const body=indexInBody(row,end);
    return {...base,kind,name,params,predicates:predicates(row.slice(end,body)),...shape(row.slice(body))};
  }
  if(kind==="type"){
    const eq=stop(row,end,["=",";"]),w=stop(row,end,["where",";"]);
    const b=bounds(row.slice(end,Math.min(eq,w)));
    const target=row[eq]==="="?parseBodyType(row.slice(eq+1,w>eq?w:-1)):undefined;
    return {...base,kind,name,params,bounds:b,target,predicates:predicates(row.slice(w,eq>w?eq:-1))};
  }
  if(kind==="trait"&&row[end]==="="&&row.at(-1)===";"){
    const w=stop(row,end+1,["where",";"]);
    return {...base,kind,name,params,alias:true,predicates:predicates(row.slice(w,-1)),
      bounds:parseBodyBounds(row.slice(end+1,w)),items:[]};
  }
  const body=indexInBody(row,end);
  if(kind==="enum"){
    const cases=parts(row.slice(body+1,-1)).map(variant);
    return {...base,kind,name,params,predicates:predicates(row.slice(end,body)),cases};
  }
  requireGrammar(kind==="trait","expected trait definition");
  const w=stop(row,end,["where","{"]);
  return {...base,kind,name,params,bounds:bounds(row.slice(end,w)),predicates:predicates(row.slice(w,body)),
    items:readItems(row.slice(body+1,-1),options,true)};
}

function readItem(d:Declaration,notes:Row,options:BodyDeclarationOptions):Item{
  const {row,start}=d;
  let i=start;
  while(["unsafe","safe","async","default","auto","final"].includes(row[i])&&!["!",":"].includes(row[i+1])||
    row[i]==="const"&&["unsafe","extern","async","fn","impl","trait"].includes(row[i+1]))i++;
  if(row[i]==="extern"&&row[i+1]!=="crate"){
    let at=i+1;
    const abi=row[at]?.startsWith('"')?row[at++]:undefined;
    if(row[at]==="{")return {...d,notes,modifiers:row.slice(start,i),kind:"extern",abi,items:readItems(row.slice(at+1,-1),options,true)};
    i=at;
  }
  const base={...d,notes,modifiers:row.slice(start,i)};
  const kind=row[i];
  if(kind==="use"||kind==="extern"&&row[i+1]==="crate"){
    const plan:Directives={uses:[],modules:[]};
    const from=attributes(row).end;
    requireGrammar(readDirective(row,from,plan)===row.length,"invalid import");
    return {...base,kind:"use",uses:plan.uses};
  }
  if(kind==="mod"){
    requireGrammar(row[i+2]===";"||row[i+2]==="{","invalid module declaration");
    return {...base,kind,name:nameAt(row,i+1),body:row[i+2]===";"?undefined:row.slice(i+3,-1)};
  }
  if(kind==="fn")return signature(base,i,options);
  if(kind==="impl")return implementation(base,i,options);
  if(["struct","type","enum","union","trait"].includes(kind))return definition(base,i,options);
  if(kind==="const"||kind==="static"){
    const mutable=kind==="static"&&row[i+1]==="mut",name=nameAt(row,i+1+Number(mutable));
    const k=i+2+Number(mutable);
    requireGrammar(row[k]===":"&&row.at(-1)===";","expected typed constant "+name);
    const eq=stop(row,k+1,["=",";"]);
    return {...base,kind,name,type:parseBodyType(row.slice(k+1,eq)),mutable,init:!options.signaturesOnly&&row[eq]==="="?initializer(row.slice(eq+1,-1)):undefined};
  }
  const bang=row.indexOf("!",i);
  if(kind==="macro"||bang>i)return {...base,kind:"macro",name:kind==="macro"?nameAt(row,i+1):row.slice(i,bang).join("")};
  throw SyntaxError("unknown body item "+row.slice(i,i+3).join(" "));
}
// The original row always includes the body. In signature-only mode a
// caller can inspect its presence without parsing the implementation.
export function bodyDeclaration(d:Declaration,options:BodyDeclarationOptions={}):Item{
  return readItem(d,[],options);
}
export function bodyDeclarations(input:Row,options:BodyDeclarationOptions={}){
  return readItems(input,options,false);
}
function readItems(input:Row,options:BodyDeclarationOptions,nested:boolean){
  const tokens:Row=[],notes=new Map<number,Row>();
  for(const word of input){
    if(word.startsWith("//")){
      const list=notes.get(tokens.length)??[];
      list.push(word);
      notes.set(tokens.length,list);
    }else tokens.push(word);
  }
  const items:Item[]=[];
  for(let i=0;i<tokens.length;){
    if(tokens[i]===";"){i++;continue;}
    const start=visibility(tokens,attributes(tokens,i).end).end;
    const end=itemEnd(tokens,start);
    requireGrammar(end>start,"missing item");
    const item=declaration(tokens.slice(i,end));
    if(!nested||!options.member||options.member(item)){
      const d=readItem(item,[],options);
      let k=i;
      const attach=(target:Row,until:number)=>{
        for(;k<until;k++){
          const comments=notes.get(k);
          if(comments)target.push(...comments);
        }
      };
      // Item boundaries come from the comment-free grammar. Associate
      // the original comments *after* parsing so the row used for method
      // identity remains identical to the indexed, comment-free row.
      if(notes.size&&!options.member&&(d.kind==="impl"||d.kind==="extern"||d.kind==="trait"&&!d.alias)){
        let pos=end-1,depth=1;
        while(depth&&pos>i){
          const word=tokens[--pos];
          if(word==="}")depth++;
          else if(word==="{")depth--;
        }
        attach(d.notes,pos+1);
        for(const member of d.items){
          while(tokens[k]===";")attach(d.notes,k+1);
          attach(member.notes,k+member.row.length);
        }
      }
      attach(d.notes,end);
      items.push(d);
    }
    i=end;
  }
  return items;
}
