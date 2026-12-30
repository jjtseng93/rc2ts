import {tokenize,FrontmatterAllowed} from "../output/rustc_lexer/src/lib";
import {LayoutCx,LayoutTy,ReprOptions,IntRepr,Integer,Size} from "./layout";
import {identifierToken} from "./rust-tokens";
import {metadataAttribute} from "./item-attributes";
// Keep balanced groups as opaque handles in the parent list. Rust's lexer
// gives byte lengths, so indexing the JavaScript string would split Unicode.
export class Groups {
  readonly nodes=new Map<string,string[]>();
  root:string[]=[];
  add(open:string,row:string[]){
    const id=open+this.nodes.size;
    this.nodes.set(id,row);
    return id;
  }
  constructor(source:string){
    let cursor=0;
    const lexer=tokenize(source,FrontmatterAllowed.No);
    let at=0,last=-1,current=this.root;
    const parents:string[][]=[],ends:string[]=[];
    for(let token=lexer.next();token!==null;token=lexer.next()){
      const start=at;
      at+=token.len;
      const from=cursor;
      for(let n=start;n<at;){
        const cp=source.codePointAt(cursor)!;
        cursor+=cp>65535?2:1;
        n+=cp<128?1:cp<2048?2:cp<65536?3:4;
      }
      const t=source.slice(from,cursor);
      if(t.trim()===""||t.startsWith("//"))continue;
      if(t.startsWith("/*")){
        if(!t.endsWith("*/"))throw SyntaxError("unterminated comment");
        continue;
      }
      if(t==="("||t==="["||t==="{"){
        const id=t+this.nodes.size;
        current.push(id);
        parents.push(current);
        ends.push(t==="("?")":t==="["?"]":"}");
        current=[];
        this.nodes.set(id,current);
      }else if(t===")"||t==="]"||t==="}"){
        if(t!==ends.pop())throw SyntaxError("unexpected "+t);
        current=parents.pop()!;
      }else if(current.at(-1)==="."&&/^(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(t)){
        // The lexer sees a float in x.0.1. After a field operator those
        // digits name two successive tuple fields. Leave 0.1 and ..0.1 alone.
        const [outer,inner]=t.split(".");
        current.push(outer,".",inner);
      }else{
        const joint=last===start?current[current.length-1]+t:"";
        if(["::","=>","->","..","==","!=","&&","||","<=",">=","+=","-="].includes(joint))current.pop();
        else {current.push(t);last=at;continue;}
        current.push(joint);
      }
      last=at;
    }
    if(ends.length)throw SyntaxError("missing "+ends.pop());
  }
  render(list:string[]):string{
    let out="";
    for(const t of list){
      const inner=this.nodes.get(t);
      if(!inner)out+=t+" ";
      else out+=t[0]+this.render(inner)+(t[0]==="("?")":t[0]==="["?"]":"}")+" ";
    }
    return out;
  }
  // Apply the same cfg pass as the module reader without turning tokens
  // back into source text. Re-lexing spaced tokens would lose adjacency
  // in compound operators and could change the spelling of literals.
  flat(items=this.root){
    const out:string[]=[];
    const walk=(list:string[])=>{
      for(const t of list){
        const body=this.nodes.get(t);
        if(!body){out.push(t);continue;}
        out.push(t[0]);
        walk(body);
        out.push(t[0]==="("?")":t[0]==="["?"]":"}");
      }
    };
    walk(items);
    return out;
  }
  regroup(tokens:string[]){
    this.nodes.clear();
    let i=0;
    const read=(end?:string):string[]=>{
      const out:string[]=[];
      while(i<tokens.length){
        const t=tokens[i++];
        if(t===end)return out;
        if([")","]","}"].includes(t))throw SyntaxError("unexpected "+t);
        if(["(","[","{"].includes(t))out.push(this.add(t,read(t==="("?")":t==="["?"]":"}")));
        else out.push(t);
      }
      if(end)throw SyntaxError("missing "+end);
      return out;
    };
    this.root=read();
  }
  body(id:string){
    const list=this.nodes.get(id);
    if(!list)throw SyntaxError("expected group");
    return list;
  }
}


export function split(list:string[],sep=","){
  const result:string[][]=[];
  let part:string[]=[];
  for(const token of list){
    if(token===sep){result.push(part);part=[];}
    else part.push(token);
  }
  if(part.length)result.push(part);
  return result;
}
export class RecordDef {
  variants=new Map<string,RecordDef>();
  payload="";
  fields=new Map<string,string[]>();
  methods=new Map<string,string[]>();
  copy=false;
  repr=new ReprOptions();
  constructor(readonly name:string){}
}
// A unit variant has no payload delimiter. Empty tuple and record variants
// also have no fields, but still require () and {} at the use site.
export function variantBindings(g:Groups,def:RecordDef,pattern:string[]){
  if(!(g instanceof Groups)||!(def instanceof RecordDef)||!Array.isArray(pattern))throw TypeError("expected variant pattern");
  const bindings=new Map<string,string>();
  if(!def.payload){
    if(pattern.length)throw SyntaxError("expected unit variant");
    return bindings;
  }
  if(pattern.length!==1||!pattern[0].startsWith(def.payload))throw SyntaxError("expected variant payload");
  const named=def.payload==="{",seen=new Set<string>();
  let rest=false;
  for(const part of split(g.body(pattern[0]))){
    if(rest)throw SyntaxError("expected final ..");
    if(named&&part.length===1&&part[0]===".."){rest=true;continue;}
    const key=named?part[0]:String(seen.size);
    const rename=named&&part[1]===":",name=part[rename?2:0];
    if(!def.fields.has(key)||seen.has(key)||part.length!==(rename?3:1)||!identifierToken(name))
      throw SyntaxError("invalid variant field "+key);
    seen.add(key);
    if(name==="_")continue;
    if(bindings.has(name))throw SyntaxError("duplicate binding "+name);
    bindings.set(name,key);
  }
  if(!rest&&seen.size!==def.fields.size)throw SyntaxError("variant arity");
  return bindings;
}
export function addField(def:RecordDef,field:string[],id:string){
  if(field[0]==="pub")field.shift();
  if(id.startsWith("{")){
    if(field[1]!==":")throw SyntaxError("field declaration");
    if(field[0]==="__proto__"||def.fields.has(field[0]))throw SyntaxError("invalid or duplicate field "+field[0]);
    def.fields.set(field[0],field.slice(2));
  }else def.fields.set(String(def.fields.size),field);
}
export function fieldIndex(def:RecordDef,name:string){
  let i=0;for(const key of def.fields.keys()){if(key===name)return i;i++;}return -1;
}
export function boundary(text:string,byte:number){
  let at=0;
  for(let i=0;i<text.length;){
    if(at===byte)return i;
    const cp=text.codePointAt(i)!;
    at+=cp<128?1:cp<2048?2:cp<65536?3:4;
    i+=cp>65535?2:1;
  }
  return at===byte?text.length:-1;
}
function integerBytes(name:string){
  const bits=name.slice(1);
  if(bits==="size")return 0;
  if(!["8","16","32","64","128"].includes(bits))throw TypeError("unsupported integer "+name);
  return Number(bits)/8;
}
export class RecordLayouts {
  constructor(readonly g:Groups){}
  readonly defs=new Map<string,RecordDef>();
  readonly cx=new LayoutCx();
  readonly types=new Map<string,LayoutTy>();
  ty(tokens:string[]):LayoutTy{
    const t=tokens[0];
    if(t==="&"||t==="*"){
      const target=tokens[tokens.length-1];
      const fat=target==="str"||target.startsWith("[")&&!this.g.body(target).includes(";");
      return new LayoutTy(t==="&"?"Ref":"RawPtr",[fat?this.ty([target]):new LayoutTy("Tuple")]);
    }
    if(t.startsWith("("))return new LayoutTy("Tuple",split(this.g.body(t)).map(p=>this.ty(p)));
    if(t.startsWith("[")){
      const parts=split(this.g.body(t),";");
      return new LayoutTy(parts.length===1?"Slice":"Array",[this.ty(parts[0])],parts.length===1?0:Number(parts[1][0]));
    }
    const cached=this.types.get(t);
    if(cached)return cached;
    const def=this.defs.get(t);
    if(def){
      const fields:LayoutTy[]=[];
      for(const spec of def.fields.values())fields.push(this.ty(spec));
      const variants:LayoutTy[]=[];
      for(const variant of def.variants.values()){
        const payload:LayoutTy[]=[];
        for(const spec of variant.fields.values())payload.push(this.ty(spec));
        variants.push(new LayoutTy("Adt",payload));
      }
      const ty=new LayoutTy("Adt",fields,0,def.repr,variants.length?variants:undefined);
      this.types.set(t,ty);
      return ty;
    }
    if(t==="str"||t==="bool"||t==="char")return new LayoutTy(t==="str"?"Str":t==="bool"?"Bool":"Char");
    if(t.startsWith("i")||t.startsWith("u"))return new LayoutTy(t.startsWith("i")?"Int":"Uint",[],integerBytes(t));
    throw TypeError("unknown layout "+t);
  }
  query(op:string,args:string[]){
    const ty=this.ty(args);
    if(!ty.is_sized(this.cx.tcx(),0))throw SyntaxError("E0277 unsized");
    const layout=this.cx.layout_of(ty);
    if(op==="size_of")return layout.size.bytes;
    if(op==="align_of")return layout.align;
    const def=this.defs.get(args[0]);
    const key=args[2];
    const index=def?fieldIndex(def,key):Number(key);
    const offset=layout.fields.offsets.at(index);
    if(index<0||!Number.isInteger(index)||!(offset instanceof Size))throw SyntaxError("E0609 offset_of");
    return offset.bytes;
  }
  declare(name:string,id:string,attrs:string[],isEnum=false,fields?:string[][]){
    const def=new RecordDef(name);
    this.defs.set(name,def);
    for(const field of fields??split(this.g.body(id))){
      if(isEnum){
        let at=0;
        while(field[at]==="#"&&field[at+1]?.startsWith("[")&&metadataAttribute(this.g.flat(this.g.body(field[at+1])),"member"))at+=2;
        const name=field[at++],group=field[at];
        if(!identifierToken(name)||name==="__proto__"||def.variants.has(name))throw SyntaxError("invalid or duplicate variant "+name);
        if(group&&(field.length!==at+1||!group.startsWith("(")&&!group.startsWith("{")))throw SyntaxError("expected enum payload");
        const child=new RecordDef(name);
        if(group){
          child.payload=group[0];
          for(const part of split(this.g.body(group)))addField(child,part,group);
        }
        def.variants.set(name,child);
        continue;
      }
      addField(def,field,id);
    }
    for(const attr of attrs){
      const [kind,group]=this.g.body(attr);
      if(kind==="derive")def.copy ||= this.g.body(group).includes("Copy");
      else if(kind==="repr"){
        let c=false,align=0,pack=0,int:IntRepr|undefined;
        for(const [option,value] of split(this.g.body(group))){
          if(option==="C")c=true;
          else if(option==="align")align=Number(this.g.body(value)[0]);
          else if(option==="packed")pack=value?Number(this.g.body(value)[0]):1;
          else if(option.startsWith("u"))int=new IntRepr(Math.log2(integerBytes(option)) as Integer);
          else throw SyntaxError("unsupported repr "+option);
        }
        def.repr=new ReprOptions(c,align,pack,int);
      }else throw SyntaxError("unsupported attribute "+kind);
    }
  }
}
