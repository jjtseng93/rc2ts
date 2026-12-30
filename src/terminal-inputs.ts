// A Vec-backed recursive stream is an input contract. Validate every variant,
// including variants rejected at runtime. Use one shape across all tags so that
// AOT can read nested payloads without losing the object layout at a join.
import {ident} from "./byte-scans";
import {includes} from "./clock-inputs";
import {Effects} from "./host-style";
import {parts,type Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import type {RecordIndex} from "./record-index";
import {metadata,shape} from "./record-repetitions";
import {ensure} from "./sequence-expr";
import {ansiInputs} from "./style-inputs";

export function terminalInputs(ctx:RecordIndex,module:string,stream:string,tree:string){
  const s=ctx.scope,cell=s.find(["Cell"]),{colors,effects,color}=ansiInputs(ctx);
  ensure(cell?.name==="Cell"&&cell.owner.id==="core::cell"&&cell.kind==="struct");
  ensure(includes(colors,"pub const fn on_default(self)->crate::Style{crate::Style::new().fg_color(Some(Color::Ansi(self)))}"));
  function effect(name:string){
    const value=Effects[name as keyof typeof Effects];
    const code=({BOLD:1,DIMMED:2,ITALIC:3,UNDERLINE:4,STRIKETHROUGH:9} as Record<string,number>)[name];
    ensure(typeof value==="number"&&code&&includes(effects,"pub const "+name+":Self=Self(1<<"+Math.log2(value)+");")&&
      includes(effects,'name:"'+name+'",escape:escape!("'+code+'")'));
    return "Effects."+name;
  }
  return {color,effect,...terminalTypes(ctx,module,stream,tree)};
}

export function terminalTypes(ctx:RecordIndex,module:string,stream:string,tree:string){
  const s=ctx.scope;
  function binding(name:string,kind:string){
    const b=s.find([name]);ensure(b?.kind===kind&&b.name===name&&b.owner.local&&b.owner.id.split("::").at(-1)===module);
    const d=b.owner.source().items.get(name);ensure(d&&metadata(d.attrs.filter(a=>!shape(a,"derive(Clone,Debug,Default,PartialEq)"))));
    return {b,row:d.row.slice(d.start)};
  }
  const vec=binding(stream,"struct"),item=binding(tree,"enum"),vars=new Map<string,{tuple:boolean;keys:Row;types:Row;width?:string}>(),fields=new Map<string,string>();
  const names={stream,tree};
  ensure(vec.b.owner===item.b.owner&&shape(vec.row,"struct @stream<'@a>(Vec<@tree<'@a>>);",names));
  const i=item.row.indexOf("{");
  const head=shape(item.row.slice(0,i),"enum @tree<'@a>",{tree});ensure(head);
  for(const row of parts(item.row.slice(i+1,-1))){
    const c=new MethodSyntax(row),name=ident(c),tuple=c.peek()==="(",keys:Row=[],types:Row=[];
    let width:string|undefined;
    ensure(!vars.has(name));
    if(c.peek())for(const p of parts(c.group(tuple?"(":"{"))){
      const t=new MethodSyntax(p);let key="";
      if(!tuple){key=ident(t);t.need(":");}
      let type:string;
      if(t.accept("u8")||t.accept("u16")){type="number";key||="n";width=p.at(-1);}
      else if(t.accept(stream,"<","'",head.a,">")){type=stream;key||="stream";}
      else {
        const optional=t.accept("Option","<");t.need("&","'",head.a,"str");if(optional)t.need(">");
        type=optional?"string|null":"string";key||="txt";
      }
      t.done();ensure(!keys.includes(key)&&key!=="kind");keys.push(key);types.push(type);
      const old=fields.get(key);ensure(!old||old.split("|")[0]===type.split("|")[0]);
      fields.set(key,old?.endsWith("|null")?old:type);
    }
    c.done();vars.set(name,{tuple,keys,types,width});
  }
  const tags=[...vars.keys()].map(tag=>JSON.stringify(tag)).join(" | ");
  const content="export type "+stream+" = readonly "+tree+"[];\nexport type "+tree+" = {\n"+
    "  readonly kind: "+tags+";\n"+[...fields].map(([k,v])=>"  readonly "+k+": "+v+";").join("\n")+"\n};\n";
  const spec=ctx.contractType(vec.b,content);
  return {vars,spec,fields,owner:vec.b.owner};
}
