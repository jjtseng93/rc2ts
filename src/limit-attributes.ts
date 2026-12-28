// Crate-level settings from early attribute parsing. Resolve each
// find_attr! expansion against the selected AttributeKind declaration.
import {inside,print,read,type Captures} from "./choice-head";
import {distinct,sections} from "./expansion-bridge";
import {parts,type Row} from "./item-syntax";
import {limitedParser} from "./limited-parser";
import {listedPatterns} from "./lint-find";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {localModule,scalarTypes} from "./scalar-cursor";
import {need} from "./traversal-model";

function word(row:Row,suffix=""){
  need(row.length===1&&row[0].endsWith(suffix),"unsigned default");
  const n=row[0].slice(0,row[0].length-suffix.length);
  need(/^(?:0|[1-9]\d*)$/.test(n)&&BigInt(n)<1n<<64n,"usize default");
  return n+"n";
}

function filters(ctx:RecordIndex,names:Row){
  const result=new Map<string,string>();
  for(const name of parts(inside(names,"["))){
    const a=read(name,"sym::@symbol"),id=typeName(a.symbol[0]);
    const value=ctx.scope.find(["sym",id])?.symbolValue;
    need(value!==undefined&&!result.has(id),"attribute symbol "+id);
    result.set(id,value);
  }
  need(result.size,"attribute filters");
  return result;
}

function recursion(row:Row,a:Captures){
  const b=read(row,`fn @recurse(@attrs:&[Attribute],@sess:&Session)->Limit{
    let @from=find_attr!@@find.unwrap_or(@@fallback);
    Limit::new(@sess.opts.unstable_opts.min_recursion_limit.map_or(@from,|@min|@min.max(@from)),)
  }`,{recurse:a.recurse});
  distinct([b.recurse[0],b.attrs[0],b.sess[0],b.from[0],b.min[0],"find_attr","max","Limit","RecursionLimit"]);
  return b;
}

export function limitAttributes(tokens:Row,get?:()=>RecordIndex){
  if(!get||!["AttributeParser","parse_limited_all","Limits","min_recursion_limit","find_attr"].every(t=>tokens.includes(t)))return;
  const {items,header,imports,footer}=sections(tokens);
  need(items.length===2,"early limit settings");
  read(imports,`use rustc_ast::{self as ast,DUMMY_NODE_ID};
    use rustc_attr_ir::target::{AstTarget,Target};use rustc_attr_ir::{Attribute,find_attr};
    use rustc_attr_parsing::{AttributeParser,ShouldEmit};use rustc_feature::Features;
    use rustc_session::{Limits,Session};use rustc_span::{DUMMY_SP,sym};use rustc_structures::Limit;`);
  const ctx=get(),s=ctx.scope;
  scalarTypes(s,["usize"],["Some","None"]);
  const a=read(items[0].body,`pub fn @fn(@krate:&[ast::Attribute],@sess:&Session,@features:&Features)->Limits{
    let @attrs=AttributeParser::parse_limited_all(
      @sess,&@krate,Some(&|@attr|{@attr.has_any_name(&@@names)}),
      AstTarget::None(Target::Crate),DUMMY_SP,DUMMY_NODE_ID,Some(@features),
      ShouldEmit::EarlyFatal{also_emit_lints:@emit},None,None,
    );
    let @attrs=&@attrs;
    Limits{
      recursion_limit:@recurse(@attrs,@sess),
      move_size_limit:find_attr!@@move.unwrap_or(Limit::new(@sess.opts.unstable_opts.move_size_limit.unwrap_or(@@zero))),
      type_length_limit:find_attr!@@length.unwrap_or(Limit::new(@@base.pow(@@exponent))),
      pattern_complexity_limit:find_attr!@@complex.unwrap_or(Limit::unlimited()),
    }
  }`);
  const b=recursion(items[1].body,a),symbols=filters(ctx,a.names);
  need(a.emit[0]==="true"||a.emit[0]==="false","lint policy");
  const all:string[]=[],selected=new Map<string,number>();
  function arm(row:Row,subject:Row,number=false){
    const args=inside(row,"("),env=read(args,"@attrs,@tag{limit}=>"+(number?"limit.0":"*limit"),{attrs:subject});
    const tag=typeName(env.tag[0]);
    const variants=listedPatterns(s,"find_attr",args,subject[0],tag+"{limit}",number?"limit.0":"*limit");
    const fields=variants.get(tag)?.fields;
    need(!s.find([tag])&&!selected.has(tag)&&fields?.size===1&&fields.get("limit")?.type.join("")==="Limit",
      "single word attribute "+tag);
    if(!all.length)all.push(...variants.keys());
    selected.set(tag,all.indexOf(tag));
    return tag;
  }
  const move=arm(a.move,a.attrs),length=arm(a.length,a.attrs),complex=arm(a.complex,a.attrs),rec=arm(b.find,b.attrs,true);
  distinct([a.fn[0],a.recurse[0],a.krate[0],a.sess[0],a.features[0],a.attrs[0],a.attr[0],...selected.keys(),
    "ast","DUMMY_NODE_ID","AstTarget","Target","Attribute","find_attr","AttributeParser","ShouldEmit",
    "Features","Limits","Session","DUMMY_SP","sym","Limit","Some","None","Option","max"]);
  const base=word(a.base,"usize"),exponent=word(a.exponent);
  need(BigInt(exponent.slice(0,-1))<64n&&BigInt(base.slice(0,-1))**BigInt(exponent.slice(0,-1))<1n<<64n,"power overflow");
  const target=limitedParser(ctx,all,selected,symbols);
  const comments=items[0].comments.map(c=>"        "+c+"\n").join("");
  return [...header,
    'import { ast, DUMMY_NODE_ID, AstTarget, Attribute, find_attr, AttributeParser, ShouldEmit,',
    '    Features, Limits, Session, DUMMY_SP, sym, Limit, Some, None, Option, max,',
    '    '+[move,length,complex,rec].join(", ")+' } from '+JSON.stringify(localModule(s,"api")),
    'import { Target } from '+JSON.stringify(target),"",...items[0].docs,
    print(a,`export function @fn(@krate: readonly ast.Attribute[], @sess: Session, @features: Features, AttributeParser: AttributeParser): Limits {
    let @attrs = AttributeParser.parse_limited_all(
        @sess,
        @krate,
        (@attr: ast.Attribute) => {
            return @attr.has_any_name([
${[...symbols.keys()].map(k=>"                sym."+k+",").join("\n")}
            ])
        },
        AstTarget.None(Target.Crate),
        DUMMY_SP,
        DUMMY_NODE_ID,
        Some(@features),
__COMMENTS__        ShouldEmit.EarlyFatal({ also_emit_lints: @emit }),
        None,
        None,
    )
    return {
        recursion_limit: @recurse(@attrs, @sess),
        move_size_limit: Option(find_attr(@attrs, ${move}))
            .unwrap_or(Limit.new(@sess.opts.unstable_opts.move_size_limit ?? ${word(a.zero)})),
        type_length_limit: Option(find_attr(@attrs, ${length}))
            .unwrap_or(Limit.new(${base} ** ${exponent})),
        pattern_complexity_limit: Option(find_attr(@attrs, ${complex}))
            .unwrap_or(Limit.unlimited()),
    }
}`).replace("__COMMENTS__",()=>comments),
    "",...items[1].docs,...items[1].comments,print(b,`function @recurse(@attrs: readonly Attribute[], @sess: Session): Limit {
    let @from = find_attr(@attrs, ${rec})?.v0 ?? ${word(b.fallback)}
    return Limit.new(
        max(@sess.opts.unstable_opts.min_recursion_limit ?? @from, @from),
    )
}`),...footer,""].join("\n");
}
