import {visibility,publicTupleField,type Visibility} from "./use";
import {Groups,RecordLayouts} from "./source-groups";
import {identifierToken,identifierName,rustTokens,tsName} from "./rust";
import {attributeComment,attributeError,metadataAttribute} from "./item-attributes";

import {close,parts,parametersAt,functionHeader,type Row} from "./item-syntax";
export {close,parts,type Row} from "./item-syntax";
export function ident(token:string){
  if(!identifierToken(token))throw SyntaxError("expected identifier, got "+token);
  return tsName(identifierName(token));
}
export class Item {
  notes:string[]=[];
  vis:Visibility="";
  params:Row[]=[];
  generics:Row[]=[];
  result:Row=[];
  mutable=false;
  methods:Item[]=[];
  traits:Row=[];
  args:Row=[];
  assoc=new Map<string,Row>();
  constructor(readonly kind:string,readonly name:string,readonly body:Row){}
}

// Keep declarations and impls in the lexical order of the Rust source.
// Layout queries share definitions with the compiler, but never its MIR.
export class SourceItems extends RecordLayouts {
  records=new Map<string,Item>();
  traits=new Map<string,Item>();
  functions=new Map<string,Item>();
  impls:Item[]=[];
  items:Item[];
  constructor(g:Groups){
    super(g);
    this.items=this.read(g.root);
    for(const item of this.impls){
      const owner=this.records.get(item.name);
      if(owner){
        owner.methods.push(...item.methods);
        owner.traits.push(...item.traits);
      }
    }
  }
  read(row:Row,parent?:Item){
    const out:Item[]=[];
    let attrs:Row=[],notes:Row=[];
    const annotation=(group:string)=>rustTokens(this.g.render(this.g.body(group)));
    for(let i=0;i<row.length;){
      const access=visibility(row,i,this.g);
      i=access.end;
      const kind=row[i++];
      if(kind.startsWith("//")){notes.push(kind);continue;}
      if(kind===";")continue;
      if(access.scope&&!["pub","crate","self","in crate","in self"].includes(access.scope))
        throw SyntaxError("限制可見性需要來源模組索引");
      if(kind==="#"){
        const inner=row[i]==="!";
        if(inner)i++;
        const group=row[i++];
        if(!group?.startsWith("["))throw SyntaxError("預期屬性");
        const attr=annotation(group);
        if(metadataAttribute(attr,inner?"crate":"item")){
          if(inner&&(out.length||parent))throw attributeError(attr,true);
          notes.push(attributeComment([inner?"#!":"#","[",...attr,"]"]));
        }else if(!inner&&["repr","derive"].includes(attr[0]))attrs.push(group);
        else throw attributeError(attr,inner);
        continue;
      }
      if(attrs.length&&kind!=="struct"&&kind!=="enum")throw attributeError(annotation(attrs[0]));
      if(kind==="use"){
        if(!["std","core"].includes(row[i])||row[i+2]!=="mem")throw SyntaxError("unsupported import");
        i+=5;
        continue;
      }
      if(kind==="type"&&parent){
        const end=row.indexOf(";",i);
        if(end<0)throw SyntaxError("associated type");
        parent.assoc.set(row[i],row.slice(i+2,end));
        i=end+1;
        continue;
      }
      if(kind==="static"&&!parent){
        const mutable=row[i]==="mut";
        if(mutable)i++;
        const name=ident(row[i++]),eq=row.indexOf("=",i),end=row.indexOf(";",i);
        if(row[i]!==":"||eq<=i+1||end<=eq+1)throw SyntaxError("expected static initializer");
        const item=new Item(kind,name,row.slice(eq+1,end));
        item.notes=notes;
        notes=[];
        item.vis=access.scope;
        item.mutable=mutable;
        item.result=row.slice(i+1,eq);
        out.push(item);
        i=end+1;
        continue;
      }
      if(!["struct","enum","trait","impl","fn"].includes(kind))throw SyntaxError("unsupported item "+kind);
      const fn=kind==="fn"?functionHeader(row,i-1,this.g):undefined;
      if(kind==="fn"&&!fn)throw SyntaxError("expected function signature");
      let name=kind==="impl"?"":ident(row[i++]);
      const header=fn?{params:fn.generics,end:fn.body}:parametersAt(row,i);
      const gen=header.params.filter(p=>!p[0].startsWith("'"));
      i=header.end;
      let args:Row=[],trait="";
      if(kind==="impl"){
        if(row[i+1]==="for"){trait=ident(row[i]);i+=2;}
        name=ident(row[i++]);
        if(row[i]==="<"){
          const end=close(row,i);
          args=row.slice(i+1,end);
          i=end+1;
        }
      }
      const body=row[i++];
      const item=new Item(kind,name,body===";"?[]:this.g.body(body));
      item.notes=notes;
      notes=[];
      item.vis=access.scope;
      item.generics=gen;
      item.args=args;
      if(fn){
        item.params=fn.params;
        item.result=fn.result;
        for(const bound of fn.predicates){
          const p=gen.find(p=>p[0]===bound[0]);
          if(p)p.push(...bound.slice(1));
        }
        if(!parent)this.functions.set(name,item);
      }else if(kind==="impl"||kind==="trait"){
        if(trait)item.traits.push(trait);
        item.methods=this.read(item.body,item);
        if(kind==="trait")this.traits.set(name,item);
        else this.impls.push(item);
      }else{
        this.records.set(name,item);
        for(const id of attrs){
          const [attr,group,...rest]=this.g.body(id);
          if(!group?.startsWith("(")||rest.length)throw attributeError(annotation(id));
          if(attr==="derive"&&parts(this.g.body(group)).some(p=>p.length!==1||
              !["Clone","Copy","Debug","Default","Eq","Hash","Ord","PartialEq","PartialOrd"].includes(p[0])))
            throw SyntaxError("不支援的 derive");
          if(attr==="repr"&&kind==="enum"&&gen.length)throw attributeError(annotation(id));
        }
        if(kind==="struct"){
          const fields=parts(item.body).map(field=>{
            let i=0;
            while(field[i]==="#"){
              const attr=annotation(field[i+1]);
              if(!metadataAttribute(attr,"member"))throw attributeError(attr);
              item.notes.push(attributeComment(["#","[",...attr,"]"]));
              i+=2;
            }
            if(body.startsWith("(")&&field[i]==="pub"&&field[i+1]?.startsWith("(")&&
                publicTupleField(["pub","(",...this.g.body(field[i+1]),")"]))return field.slice(i+1);
            const {scope,end}=visibility(field,i,this.g);
            if(scope&&!["pub","crate","self","in crate","in self"].includes(scope))
              throw SyntaxError("限制可見性需要來源模組索引");
            return field.slice(end);
          });
          this.declare(name,body===";"?this.g.add("{",[]):body,attrs,false,fields);
        }else if(!gen.length)this.declare(name,body,attrs,true);
      }
      attrs=[];
      out.push(item);
    }
    return out;
  }
}

export function structuredProgram(g:Groups){
  if(g.root.some((t,i)=>["struct","enum","trait","impl"].includes(t)||t==="fn"&&g.root[i+2]==="<"))return true;
  for(let i=0;i<g.root.length;i++)if(g.root[i]==="fn"&&g.root[i+2]?.startsWith("(")){
    const params=g.body(g.root[i+2]);
    if(params.some((t,n)=>t==="&"&&/^[iu](8|16|32|size)$/.test(params[n+(params[n+1]==="mut"?2:1)])))return true;
  }
  for(const row of g.nodes.values()){
    for(let i=0;i<row.length;i++){
      const t=row[i];
      if((t.startsWith("[")&&row[i-1]!=="#"&&row[i-1]!=="!")||t==="is_char_boundary"||t==="<"&&row[i-2]==="fn")return true;
      if((row[i-1]==="="||row[i-1]==="move")&&["&","|","||"].includes(t))return true;
      if(t.startsWith("(")&&["let","="].includes(row[i-1])&&g.body(t).includes(","))return true;
    }
  }
  return false;
}
