import {item,matchArms,parts,top} from "./fragment";
import {groupEnd} from "./rust";
type Tokens=string[];
function check(ok:unknown,t:Tokens):asserts ok {
  if(!ok)throw SyntaxError("不支援的匹配流程 "+t.slice(0,50).join(" "));
}

// Lower the transition expressions in match_one, including upstream jump offsets.
function transition(t:Tokens) {
  const code=t.join("")
    .replace(/MatcherPos\{idx:([\w.+]+),matches:Rc::clone\(&mp.matches\),?\}/g,"new MatcherPos($1,Rc.clone(mp.matches))")
    .replace(/for(\w+)in(next_metavar)\.\.next_metavar\+(\w+)\{/g,"for (let $1 = $2; $1 < $2 + $3; $1++) {")
    .replace(/ifmatches!\(op,KleeneOp::(\w+)\|KleeneOp::(\w+)\)/g,"if (op === KleeneOp.$1 || op === KleeneOp.$2)")
    .replace("ifop!=KleeneOp::ZeroOrOne","if (op !== KleeneOp.ZeroOrOne)")
    .replace(/if(token_name_eq\(\w+,\w+\))/g,"if ($1)")
    .replace("if!Parser::nonterminal_may_begin_with(kind,token)","if (!nonterminal_may_begin_with(kind, token))")
    .replace('debug_assert!(parser.token!=token::Eof,"{kind:?} should not accept EOF tokens");',"debug_assert(parser.token.kind !== TokenKind.Eof, kind+\" should not accept EOF tokens\");")
    .replace("debug_assert_eq!(mp.idx,matcher.len()-1);","debug_assert(mp.idx === matcher.len() - 1);")
    .replace("if*token!=token::Eof","if (token.kind !== TokenKind.Eof)")
    .replace("ifletControlFlow::Break(result)=self.check_for_ambiguity(parser,matcher,track,checking_for_ambiguity){returnresult;}",
      "let result = self.check_for_ambiguity(parser, matcher, track, checking_for_ambiguity);if (result !== undefined) {return result;}")
    .replace("letnt=matchparser.to_mut().parse_nonterminal(kind){Err(err)=>returnSome(self.nt_parsing_error(matcher_loc,err)),Ok(nt)=>nt,};","let nt = parser.to_mut().parse_nonterminal(kind);")
    .replace("letmatches=Rc::unwrap_or_clone(mp.matches).into_iter();","let matches = Rc.unwrap_or_clone(mp.matches).into_iter();")
    .replace("returnSome(Success(self.nameize(matcher,matches)));","return Some(Success(self.nameize(matcher, matches)));")
    .replace("returnNone;","return None;").replace("MatchedSeq(vec![])","MatchedSeq([])")
    .replace("letending_mp=","let ending_mp = ").replaceAll("mp.idx+=","mp.idx += ").replaceAll("mp.idx=","mp.idx = ");
  check(!/::|!\(|\b(?:if\w+|let\w+|return\w+)\b/.test(code),t);
  let depth=0;
  return code.replace(/for \(([^)]+)\)/g,(_,s)=>"for ("+s.replaceAll(";","§")+")").split(/(?<=[{};])/).filter(Boolean).map(line=>{
    if(line==="}")depth--;
    const text="    ".repeat(depth)+line.replaceAll("§",";").replace(/,(?! )/g,", ");
    if(line.endsWith("{"))depth++;
    return text;
  });
}

function matchOne(body:Tokens){
  const start=top(body,"{"),end=groupEnd(body,start);
  check(body.slice(0,start).join("")==="letmatcher_loc=&matcher[mp.idx];track.before_match_loc(self,matcher_loc);lettoken=&parser.token;matchmatcher_loc" && body[end]==="None",body);
  const out=["let matcher_loc = matcher.at(mp.idx);","track.before_match_loc(self, matcher_loc);","let token = parser.token;","switch (matcher_loc.tag) {"];
  for(const {pattern,value} of matchArms(body.slice(start+1,end-1))){
    const p=pattern.join("").match(/^&?MatcherLoc::(\w+)(?:\{(.*)\})?$/);
    check(p && value[0]==="{",pattern);
    out.push('    case "'+p[1]+'": {');
    if(p[2])out.push("        let { "+p[2].split(",").filter(x=>x && x!=="..").join(", ")+" } = matcher_loc.data;");
    out.push(...transition(value.slice(1,-1)).map(l=>"        "+l));
    if(!out.at(-1)?.trim().startsWith("return "))out.push("        break;");
    out.push("    }");
  }
  return [...out,"}","return None;"];
}

export function matcher(t:Tokens,source:string[],path:string){
  const impl=item(t,"impl","TtParser");
  const pos=item(t,"struct","MatcherPos"),push=item(item(t,"impl","MatcherPos").body,"fn","push_match");
  const def=item(t,"struct","TtParser");
  const [init,empty,inner,one,ambiguity,parse,names]=["new","has_no_remaining_items_for_step","parse_tt_inner","match_one","check_for_ambiguity","parse_tt","nameize"].map(n=>item(impl.body,"fn",n));
  source.push(pos.tokens.join(" "),"impl MatcherPos { "+push.tokens.join(" ")+" }",def.tokens.join(" "),"impl TtParser {",
    ...[init,empty,inner,one,ambiguity,parse,names].map(m=>m.tokens.join(" ")),"}");
  check(pos.body.join("")==="idx:usize,matches:Rc<Vec<NamedMatch>>," && push.body.join("").includes("for_in0..seq_depth-1{matchcurr{MatchedSeq(seq)=>curr=seq.last_mut().unwrap(),"),push.body);
  const fields=parts(def.body).map(f=>{
    const v=parts(init.body.slice(2,-1)).find(p=>p[0]===f[0]);
    check(v && ["vec![]","Rc::new(vec![])","false"].includes(v.slice(2).join("")),f);
    return "    "+f[0]+": "+f.slice(2).join("").replace("Vec<MatcherPos>","Positions<MatcherPos>").replace("bool","boolean")+" = "+(v[2]==="false"?"false":v[2]==="Rc"?"new Rc<NamedMatch[]>([])":"new Positions<MatcherPos>()")+";";
  });
  check(empty.body.join("")==="self.cur_mps.is_empty()" && inner.body.join("").includes("self.cur_mps.append(&mutself.next_mps);parser.to_mut().bump();None"),inner.body);
  check(ambiguity.body.join("").includes("self.match_one(parser,matcher,mp,track,true)") && parse.body.join("").includes("self.parse_tt_inner(parser,matcher,track)"),parse.body);
  const panic=names.body.find(x=>x.startsWith('"'));
  check(panic && names.body.includes("MetaVarDecl"),names.body);
  return ['import { Cow, ControlFlow, Rc, Parser, Tracker, Option, Some, None, Positions, NamedMatch, NamedMatches, NamedParseResult, MatchedSeq, MatchedSingle, sequence, Success, Failure, Ambiguity, debug_assert, token_name_eq, nonterminal_may_begin_with } from "'+path+'";',"",
    `class MatcherPos {
    constructor(public idx: usize, public matches: Rc<Vec<NamedMatch>>) {}
    push_match(metavar_idx: usize, seq_depth: usize, m: NamedMatch) {
        let self = this;
        let matches = Rc.make_mut(self.matches);
        if (seq_depth === 0) {
            debug_assert(metavar_idx === matches.length);
            matches.push(m);
        } else {
            let curr = matches.at(metavar_idx)!;
            for (let i = 0; i < seq_depth - 1; i++) {
                let seq = sequence(curr);
                curr = seq.at(-1)!;
            }
            sequence(curr).push(m);
        }
    }
}

export class TtParser {`,...fields,`    static new() { return new TtParser(); }
    has_no_remaining_items_for_step() {
        let self = this;
        return self.cur_mps.is_empty();
    }
    parse_tt_inner<T extends Tracker>(parser: Cow<Parser>, matcher: Locs<MatcherLoc>, track: T): Option<NamedParseResult> {
        let self = this;
        let mp;
        while ((mp=self.cur_mps.pop())) {
            let result = self.match_one(parser, matcher, mp, track, false);
            if (result) return Some(result);
        }
        if (self.next_mps.is_empty()) {
            track.failure(parser);
            return Some(Failure);
        }
        self.cur_mps.append(self.next_mps);
        parser.to_mut().bump();
        return None;
    }
    match_one<T extends Tracker>(parser: Cow<Parser>, matcher: Locs<MatcherLoc>, mp: MatcherPos, track: T, checking_for_ambiguity: boolean): Option<NamedParseResult> {
        let self = this;`,...matchOne(one.body).map(l=>"        "+l),
    `    }
    check_for_ambiguity<T extends Tracker>(parser: Cow<Parser>, matcher: Locs<MatcherLoc>, track: T, checking_for_ambiguity: boolean): ControlFlow<Option<NamedParseResult>> {
        let self = this;
        if (checking_for_ambiguity) {
            self.found_ambiguity = true;
            return ControlFlow.Break(None);
        }
        debug_assert(!self.found_ambiguity);
        let mp;
        while ((mp=self.cur_mps.pop())) {
            let result = self.match_one(parser, matcher, mp, track, true);
            debug_assert(result === null);
        }
        if (self.found_ambiguity || !self.next_mps.is_empty()) {
            self.found_ambiguity = false;
            track.ambiguity(parser);
            return ControlFlow.Break(Some(Ambiguity));
        }
        return ControlFlow.Continue();
    }
    parse_tt<T extends Tracker>(parser: Cow<Parser>, matcher: Locs<MatcherLoc>, track: T): NamedParseResult {
        let self = this;
        self.cur_mps.clear();
        self.cur_mps.push(new MatcherPos(0, Rc.clone(self.empty_matches)));
        while (true) {
            debug_assert(!self.cur_mps.is_empty());
            self.next_mps.clear();
            let res = self.parse_tt_inner(parser, matcher, track);
            if (res) return res;
        }
    }
    nameize(matcher: Locs<MatcherLoc>, res: Vec<NamedMatch>): NamedMatches {
        let ret_val = new Map<string, NamedMatch>();
        let index = 0;
        for (let i = 0; i < matcher.len(); i++) {
            let loc = matcher.at(i);
            if (loc.tag === "MetaVarDecl") {
                let bind = loc.data.bind;
                if (ret_val.has(bind.name)) throw SyntaxError(${panic});
                ret_val.set(bind.name, res.at(index++)!);
            }
        }
        return ret_val;
    }
}`,""];
}
