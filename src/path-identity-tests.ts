// Tests that derive two distinct crate and definition hashes from metadata.
import {basename} from "node:path";
import {inside,read} from "./choice-head";
import {definition,distinct} from "./expansion-bridge";
import {parts,type Row} from "./item-syntax";
import {pathIdentity} from "./path-identity";
import {identityInput} from "./path-identity-inputs";
import {stringToken} from "./record-code";
import type {RecordIndex} from "./record-index";
import {textSession} from "./text-session";
import {need} from "./traversal-model";
import {visitorSource} from "./visitor-source";

function grammar(row:Row){
  const a=read(row,`#[test]fn @test(){
    create_session_globals_then(Edition::@edition,&[],None,||{
      let @id0=StableCrateId::new(Symbol::intern(@@crate0),@@exe0,vec!@@meta0,@@version0);
      let @id1=StableCrateId::new(Symbol::intern(@@crate1),@@exe1,vec!@@meta1,@@version1);
      let @h0=@make(@id0);
      let @h1=@make(@id1);
      assert_ne!(@h0.stable_crate_id(),@h1.stable_crate_id());
      assert_ne!(@h0.local_hash(),@h1.local_hash());
      fn @make(@stable:StableCrateId)->DefPathHash{
        let @parent=DefPathHash::new(@stable,Hash64::new(@stable.as_u64()));
        let @key=DefKey{
          parent:None,
          disambiguated_data:DisambiguatedDefPathData{
            data:DefPathData::@unit,
            disambiguator:@@number,
          },
        };
        @key.compute_stable_hash(@parent)
      }
    })
  }`);
  return {a};
}

function literal(row:Row){
  const v=stringToken(row[0]);
  need(v!==undefined&&row.length===1,"hash test string literal");
  return JSON.stringify(v);
}
function args(crate:Row,exe:Row,meta:Row,version:Row){
  need(exe[0]==="true"||exe[0]==="false","binary crate flag");
  const values=parts(inside(meta,"[")).map(p=>literal(read(p,"@@s.to_string()").s));
  return "Symbol.intern("+literal(crate)+"),"+exe[0]+",vec("+values.join(",")+"),"+literal(version);
}

export function identityHashes(tokens:Row,ctx:RecordIndex,compat:string){
  const {a,d,notes,emit}=visitorSource(tokens,grammar),s=ctx.scope;
  const ids=["Hash64","DefPathHash","StableCrateId","Edition","Symbol","create_session_globals_then",
    "DefKey","DefPathData","DisambiguatedDefPathData"];
  need(ids.length===d.uses.length&&new Set(d.uses.map(u=>u.local)).size===ids.length&&d.uses.every(u=>
    ids.includes(u.local)&&u.path.at(-1)===u.local&&!u.glob&&!u.vis&&!u.extern&&s.find([u.local])?.owner===s.find(u.path)?.owner),
    "path test imports");
  distinct([...ids,"None","vec","assert_ne","session",...["test","id0","id1","h0","h1","make","stable","parent","key"].map(k=>a[k][0])]);
  need(["None","assert_ne","vec"].every(k=>s.prelude(k))&&["vec","assert_ne"].every(k=>!s.macro([k])),"path test macros");
  const ed=definition(s,"Edition","enum","rustc_span::edition");
  const entry=definition(s,"create_session_globals_then","fn","rustc_span");
  need(s.find(["rustc_span","create_default_session_globals_then"])?.owner===entry,"session creator");
  const edition=ed.source().items.get("Edition")?.row;
  need(edition&&parts(edition.slice(edition.indexOf("{")+1,-1)).some(r=>r.length===1&&r[0]===a.edition[0])&&
    ctx.load(ed)?.includes("export enum Edition "),"session edition");
  const n=a.number[0];
  need(/^[0-9]+$/.test(n)&&Number(n)<=0xffffffff,"definition disambiguator");
  const left=args(a.crate0,a.exe0,a.meta0,a.version0),right=args(a.crate1,a.exe1,a.meta1,a.version1);
  const {paths,host,keys,units,hash}=pathIdentity(ctx,compat);
  need(units.includes(a.unit[0]),"path data requires a symbol");
  const session=textSession(ctx,"create_default_session_globals_then",compat,["rustc_span","create_default_session_globals_then"],true);
  ctx.provide(s,"api",identityInput(host,paths,keys,hash,ctx.link(ed),session,compat));
  return emit`${notes(0,"fn","test")}import {Hash64,DefPathHash,StableCrateId,Edition,Symbol,create_session_globals_then,DefKey,DefPathData,None,assert_ne,vec} from "./${basename(s.file,".rs")}.api"

export function @test(){
${notes(4,"create_session_globals_then")}    using session=create_session_globals_then(Edition.@edition,[],None);
${notes(4,"let","id0")}    let @id0=StableCrateId.new(${left});
${notes(4,"let","id1")}    let @id1=StableCrateId.new(${right});

${notes(4,"let","h0")}    let @h0=@make(@id0);
${notes(4,"let","h1")}    let @h1=@make(@id1);

${notes(4,"assert_ne")}    assert_ne(@h0.stable_crate_id(),@h1.stable_crate_id());
${notes(4,"assert_ne")}    assert_ne(@h0.local_hash(),@h1.local_hash());

${notes(4,"fn","make")}    function @make(@stable:StableCrateId):DefPathHash{
        let @parent=DefPathHash.new(@stable,Hash64.new(@stable.as_u64()));
${notes(8,"let","key")}        let @key:DefKey={
            parent:None,
            disambiguated_data:{
                data:DefPathData.@unit,
                disambiguator:${String(Number(n))},
            },
        };
${notes(8,"compute_stable_hash")}        return DefKey.compute_stable_hash(@key,@parent)
    }
}
${notes(0)}`;
}
