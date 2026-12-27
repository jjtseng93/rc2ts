// An enum's name and member identifiers are atomic Rust tokens. The
// translator verifies the three chunks contain no other substitutions,
// nested repetitions or literals that could accidentally be rewritten.
class VariantRule{
  constructor(readonly derive:string,private readonly type:string,private readonly variant:string,
    private readonly before:string,private readonly member:string,private readonly after:string){}
  expand(name:string,variants:string[]){
    let out=this.before.replaceAll(this.type,name);
    const pattern=this.member.replaceAll(this.type,name);
    for(const variant of variants)out+=pattern.replaceAll(this.variant,variant);
    return out+this.after;
  }
}
export function derive(rule:string,type:string,variant:string,before:string,member:string,after:string){
  return new VariantRule(rule,type,variant,before,member,after);
}
