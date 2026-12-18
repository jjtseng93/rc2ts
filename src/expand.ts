import {ExtCtxt as Base} from "../output/rustc_expand/src/build.partial";
import type {ExpansionData} from "../output/rustc_expand/src/base.partial";
import type {Session} from "./interface";
import type {NodeId} from "./ast";
import {transcribe} from "../output/rustc_expand/src/mbe/transcribe.partial";
class RuleUsage {
  readonly used=new Map<NodeId,Set<number>>();
  record_macro_rule_usage(node_id:NodeId,rule_index:number){
    let indices=this.used.get(node_id);
    if(!indices){indices=new Set();this.used.set(node_id,indices);}
    indices.add(rule_index);
  }
}
export class ExtCtxt extends Base {
  // Keep the transcription runtime out of match-only consumers.
  readonly transcribe=transcribe;
  readonly resolver=new RuleUsage();
  constructor(sess:Session,current_expansion:ExpansionData){super(sess,current_expansion);}
}
