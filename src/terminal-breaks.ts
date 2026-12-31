import {bind,inside,print,read,type Captures} from "./choice-head";
import {matchArms,parts} from "./fragment";
import type {Row} from "./item-syntax";
import {stringToken} from "./record-code";
import {ensure} from "./sequence-expr";
import type {ParserItems} from "./terminal-parser-items";

// Compile disjunctions of pairs, in order. Track the full Cartesian product
// of the declared tags so a missing or newly added pair cannot fall through.
function pairs(p:ParserItems,a:Captures){
  const tags=[...p.vars.keys()],missing=new Set(tags.flatMap(l=>tags.map(r=>l+":"+r)));
  const lines:Row=[];
  function side(pattern:Row,name:string){
    if(bind(pattern,"_"))return {matches:tags,condition:""};
    const matches=parts(pattern,"|").map(row=>{
      const kind=row[0],definition=p.vars.get(kind);ensure(definition);
      const rhs=definition.tuple?"("+definition.keys.map(()=>"_").join(",")+")":definition.keys.length?"{..}":"";
      ensure(bind(row,kind+rhs));
      return kind;
    });
    ensure(matches.length>0);
    const values=matches.map(tag=>JSON.stringify(tag));
    const condition=matches.length===1?name+".kind === "+values[0]:"["+values.join(", ")+"].includes("+name+".kind)";
    return {matches,condition};
  }
  for(const {pattern,value} of matchArms(inside(a.rules))){
    const conditions=parts(pattern,"|").map(pair=>{
      const columns=parts(inside(pair,"("));ensure(columns.length===2);
      const left=side(columns[0],print(a,"@left")),right=side(columns[1],print(a,"@right"));
      for(const l of left.matches)for(const r of right.matches)missing.delete(l+":"+r);
      return left.condition&&right.condition?"("+left.condition+" && "+right.condition+")":
        left.condition||right.condition||"true";
    });
    const row=value[0]==="{"?inside(value):value;
    let result:string;
    const always=bind(row,"@rule::Always(@@n)",a),unit=bind(row,"@rule::@unit",a);
    if(always){
      const n=always.n.join(" ");ensure(/^(0|[1-9]\d*)$/.test(n)&&+n<=255);
      result="return "+print(a,"@rule")+".Always("+n+");";
    }else if(unit){
      ensure(["Never","Optional"].includes(unit.unit[0]));result=print(unit,"return @rule.@unit;");
    }else{
      const error=read(row,"unreachable!(@@msg)"),msg=stringToken(error.msg[0]);
      ensure(msg!==undefined&&!/[{}]/.test(msg));result="throw Error("+JSON.stringify(msg)+");";
    }
    lines.push("if ("+conditions.join(" ||\n    ")+") "+result);
  }
  ensure(!missing.size);
  return [...lines,'throw Error("invalid tree tag");'].join("\n");
}

function branches(p:ParserItems,a:Captures){
  const lines:Row=["switch ("+print(a,"@item.kind")+") {"];
  let fallback=false;
  for(const {pattern,value} of matchArms(inside(a.branches))){
    ensure(!fallback);
    const row=value[0]==="{"?inside(value).slice(0,-1):value;
    if(value[0]==="{")ensure(value.at(-2)===";");
    if(bind(pattern,"_")){
      read(row,"@out.push(@item)",a);
      lines.push(print(a,"    default: @out.push(@item);"));fallback=true;continue;
    }
    const tag=pattern[2],definition=p.vars.get(tag);ensure(definition);
    const {tuple,keys,types}=definition;
    const start="    case "+JSON.stringify(tag)+": ";
    if(tuple&&types.join()==="string"){
      const b=read(pattern,"@tree::@kind(@txt)",a);
      read(row,"@expand(@txt,&mut @out,@tree::@kind)",b);
      lines.push(start+print(b,"@expand(@item.txt, @out, @treeFn.@kind()); break;"));
    }else if(!tuple){
      read(pattern,"@tree::RefLink{disp,id}",a);read(row,"@out.push(@reflink(@defs,disp,id))",a);
      lines.push(start+print(a,"@out.push(@reflink(@defs, @item.disp, @item.id)); break;"));
    }else{
      const n=keys.length===2;
      ensure(types.join()===(n?"number,":"")+a.stream[0]);
      const b=read(pattern,"@tree::@kind("+(n?"@n,":"")+"@st)",a);
      read(row,"@out.push(@tree::@kind("+(n?"@n,":"")+"@normalize(@st,@defs)))",b);
      lines.push(start+print(b,"@out.push(@tree.@kind("+(n?"@item.n, ":"")+"@normalize(@item.stream, @defs))); break;"));
    }
  }
  ensure(fallback);
  return [...lines,"}"].map(s=>"    "+s).join("\n");
}

export function breaks(p:ParserItems){
  const derive="#[derive(Clone,Copy,Debug,PartialEq)]";
  // Always carries exactly one u8. Negative sentinels are disjoint from
  // its domain and preserve structural equality between repeated calls.
  p.declaration("enum",derive+"enum @rule{Always(u8),Never,Optional,}",
    "type @rule = number;\nconst @rule = { Always(n: number) { return n; }, Never: -1, Optional: -2 };");
  p.fn("should_break","(@left:&@tree<'_>,@right:&@tree<'_>)->@rule","(@left: @tree, @right: @tree): @rule",
    "use @tree::*;match(@left,@right)@@rules",a=>pairs(p,a));
  p.fn("is_break","(@val:&@tree<'_>)->bool","(@val: @tree): boolean",
    `matches!(@val,@tree::ParagraphBreak|@tree::LineBreak)||
      matches!(@val,@tree::PlainText(@txt)if @txt.trim().is_empty())`,
    `return @val.kind === "ParagraphBreak" || @val.kind === "LineBreak"
    || (@val.kind === "PlainText" && !str.trim(@val.txt));`);
}

export function normalize(p:ParserItems){
  p.fn("normalize","<'@a>(@stream(@input):@stream<'@a>,@defs:&mut Vec<@tree<'@a>>)->@stream<'@a>",
    "(@input: @stream, @defs: @tree[]): @stream",
    `let mut @out=Vec::with_capacity(@input.len());
      let @new_defs=@input.iter().filter(|@tt|matches!(@tt,@tree::LinkDef{..}));@defs.extend(@new_defs.cloned());
      for @item in @input{match @item @@branches}
      @out.retain(|@x|!matches!(@x,@tree::Comment(_)|@tree::LinkDef{..}));
      @out.dedup_by(|@r,@l|matches!((@r,@l),(@tree::ParagraphBreak,@tree::ParagraphBreak)));
      if @out.first().is_some_and(@is_break){@out.remove(0);}
      if @out.last().is_some_and(@is_break){@out.pop();}
      let @keep:Vec<bool>=@out.windows(3).map(|@w|{
        !((matches!(&@w[1],@tree::ParagraphBreak)
          &&matches!(@should_break(&@w[0],&@w[2]),@rule::Always(1)|@rule::Never))
          ||(matches!(&@w[1],@tree::PlainText(@txt)if @txt.trim().is_empty())
          &&matches!(@should_break(&@w[0],&@w[2]),@rule::Always(_)|@rule::Never)))
      }).collect();
      let mut @iter=iter::once(true).chain(@keep).chain(iter::once(true));@out.retain(|_|@iter.next().unwrap());
      let mut @insertions=0;
      let @insert:Vec<(usize,@tree<'_>)>=@out.windows(2).enumerate().filter_map(|(@idx,@w)|
        match @should_break(&@w[0],&@w[1]){
          @rule::Always(1)=>Some((@idx,@tree::LineBreak)),@rule::Always(2)=>Some((@idx,@tree::ParagraphBreak)),_=>None,
        }).map(|(@idx,@tt)|{@insertions+=1;(@idx+@insertions,@tt)}).collect();
      @insert.into_iter().for_each(|(@idx,@tt)|@out.insert(@idx,@tt));@stream(@out)`,
    a=>print(a,`const @out = Vec.with_capacity<@tree>(@input.length);
for (const @tt of @input) if (matches(@tt.kind, "LinkDef")) @defs.push(@tt.clone());
for (const @item of @input) {
`)+branches(p,a)+print(a,`
}
@out.retain(@x => !matches(@x.kind, "Comment", "LinkDef"));
@out.dedup_by((@r, @l) => matches(@r.kind, "ParagraphBreak") && matches(@l.kind, "ParagraphBreak"));
if (@out.first().is_some_and(@is_break)) @out.remove(0);
if (@out.last().is_some_and(@is_break)) @out.pop();

const @keep: boolean[] = @out.windows(3).map(@w => !(
    (matches(@w[1].kind, "ParagraphBreak") &&
        matches(@should_break(@w[0], @w[2]), @rule.Always(1), @rule.Never))
    || (matches(@w[1].kind, "PlainText") && !str.trim(@w[1].txt) &&
        @should_break(@w[0], @w[2]) !== @rule.Optional)
)).collect();
const $iter = iter.once(true).chain_slice(@keep).chain(iter.once(true));
@out.retain(_ => $iter.next().unwrap());

let @insertions = 0;
const @insert = @out.windows(2).enumerate()
    .filter_map((@idx, @w) => {
        switch (@should_break(@w[0], @w[1])) {
            case @rule.Always(1): return Some({ @idx, @tt: @tree.LineBreak() });
            case @rule.Always(2): return Some({ @idx, @tt: @tree.ParagraphBreak() });
            default: return None;
        }
    })
    .map(({ @idx, @tt }) => {
        @insertions += 1;
        return { @idx: @idx + @insertions, @tt };
    }).collect();
for (const { @idx, @tt } of @insert) @out.insert(@idx, @tt);
return @stream.from(@out.data);`));
}
