import { groupEnd, tsName } from "./rust";

// A projected wrapper needs an explicit continuation until its private
// implementation is available. Never bind it as the original two-arg fn.
export function guardedCall(tokens:string[],start:number) {
  const open=start+25;
  if (tokens[open]!=="{" || tokens[open+1]!=="if") return;
  const header=tokens.slice(start,open).join(" ");
  const head=/^fn (\w+) < ' (\w+) > \( (\w+) : (\w+) < ' \2 > , (\w+) : (\w+) < ' \2 > \) -> (\w+)$/.exec(header);
  if (!head) return;
  const [,name,region,ctx,context,arg,input,result]=head;
  const end=groupEnd(tokens,open);
  const guards:{negated:boolean;variant:string}[]=[];
  let fields="",route="",i=open+1;
  while (tokens[i]==="if") {
    const begin=i++;
    while (i<end && tokens[i]!=="{") i++;
    if (i>=end) return;
    const stop=groupEnd(tokens,i);
    const guard=/^if (! )?(\w+) \. (\w+(?: \. \w+)*) \. contains \( & (\w+(?: :: \w+)+) :: (\w+) \) \{ return (\w+) :: new \( \) ; \}$/.exec(tokens.slice(begin,stop).join(" "));
    if (!guard || guard[2]!==ctx || guard[6]!==result ||
        (guards.length && (fields!==guard[3] || route!==guard[4]))) return;
    fields=guard[3];
    route=guard[4];
    guards.push({negated:!!guard[1],variant:guard[5]});
    i=stop;
  }
  const tail=/^let mut (\w+) = Vec :: new \( \) ; (\w+) \( (\w+) , (\w+) , 0 , & mut \1 , false \)$/.exec(tokens.slice(i,end-1).join(" "));
  if (!tail || tail[3]!==ctx || tail[4]!==arg) return;
  const [,local,inner]=tail;
  const path=route.split(" :: "),namespace=path.slice(0,-1).join("__");
  const ids=[name,ctx,context,arg,input,result,local,inner,namespace,"Recur"];
  if (new Set(ids).size!==ids.length || ids.some(id=>tsName(id)!==id)) return;
  return {name,region,ctx,context,arg,input,result,local,inner,path,namespace,fields:fields.split(" . "),guards,
    source:"pub "+tokens.slice(start,end).join(" ")};
}

export type GuardedCall=NonNullable<ReturnType<typeof guardedCall>>;

export function matchesInner(fn:GuardedCall,header:string) {
  const m=/^fn \w+ < ' (\w+) > \( \w+ : (\w+) < ' \1 > , \w+ : (\w+) < ' \1 > , \w+ : usize , \w+ : & mut Vec < \3 < ' \1 > > , \w+ : bool (?:, )?\) -> (\w+)$/.exec(header);
  return !!m && m[2]===fn.context && m[3]===fn.input && m[4]===fn.result;
}

export function renderGuarded(fn:GuardedCall,path:string[],tree:string) {
  const {name,region,ctx,context,arg,input,result,local,inner,namespace}=fn;
  const ty=input+"<$"+region+">",sidecar="@"+arg;
  const code=[
    `import { ${result} } from "${tree}";`,
    `import * as ${namespace} from "${fn.path.slice(0,-1).join("/")}";`,
    `import { ${context}, ${input}, Recur } from "./${sidecar}";`,
    "",
    `export function ${name}<$${region}>(${ctx}: ${context}<$${region}>, ${arg}: ${ty}, ${inner}: Recur<$${region}>): ${result} {`,
  ];
  for (const {negated,variant} of fn.guards) {
    const test=`${ctx}.${path.join(".")}.includes(${namespace}.${fn.path.at(-1)}.${variant})`;
    code.push(`    if (${negated?"!":""}${test}) {`,`        return ${result}.new();`,"    }");
  }
  code.push(`    let ${local}: ${ty}[] = [];`,`    return ${inner}(${ctx}, ${arg}, 0, ${local}, false);`,"}","");
  return {code:code.join("\n"),sidecar};
}
