import {ensure} from "./body-inputs";
import {binding} from "./host-project";
import {parts,type Row} from "./item-syntax";
import {strings} from "./libpath-inputs";
import {shape,type Capture} from "./record-repetitions";
import {groupEnd} from "./rust";

// Rust format! with implicit named Display captures. Keep the spelling of
// the literal and reject unexpected captures instead of emitting arbitrary JS.
function text(s:string,expected:Row){
  const need=new Set(expected);
  const result=s.slice(1,-1).replace(/\{[\w]+\}|[{}`$]/g,(part:string)=>{
    if(part==="`"||part==="$")return "\\"+part;
    const id=part.slice(1,-1);
    ensure(part.length>2&&need.delete(id),"unexpected report capture");
    return "$"+part;
  });
  ensure(!need.size,"missing report capture");
  return "`"+result+"`";
}

function groups(body:Row,type:string,cases:Row){
  const left=new Set(cases),rows=parts(body,true);
  ensure(rows.length===2,"expected binary partition");
  const code=rows.map(row=>{
    const match=row.indexOf("=>"),result=row[match+1];
    ensure(match===row.length-2&&match%4===3&&(result==="true"||result==="false"),"invalid enum predicate");
    const labels:Row=[];
    for(let j=0;j<match;j+=4){
      ensure((!j||row[j-1]==="|")&&row[j]===type&&row[j+1]==="::"&&left.delete(row[j+2]),"invalid enum alternative");
      labels.push(type+"."+row[j+2]);
    }
    return "[["+labels.join(", ")+"], "+result+"]";
  }).join(", ");
  ensure(!left.size,"incomplete enum match");
  return code;
}

export function report(row:Row,n:Capture,cases:Row,checked:boolean){
  const {tokens,values}=strings(row),start=tokens.indexOf("match")+3,end=groupEnd(tokens,start-1);
  const at=tokens.lastIndexOf("@");
  ensure(at>end&&tokens.indexOf("@")===at&&tokens[at-2]==="("&&tokens[at+1]==="1"&&tokens[at+2]==="..","expected named positive remainder");
  // The pattern reader reserves @ for placeholders. Match the binding
  // operator itself above and omit it from the captured suffix.
  const rest=tokens.slice(end,at).concat(tokens.slice(at+1));
  ensure(shape(tokens.slice(0,start),`
    pub fn @print(&self){
      let @set=self.@set.borrow();
      #[allow(rustc::potential_query_instability)]
      let mut @sorted:Vec<_>=@set.iter().collect();
      @sorted.sort_by_key(|@info|(cmp::Reverse(@info.@overall),&@info.@description));
      for @info in @sorted{
        let @infoTy{@description,@overall,@align,@kind,@variants,..}=@info;
        println!("*");
        let @indent="*";
        let @discr=if let Some(@discr)=@info.@opt{println!("*");@discr}else{0};
        let mut @max=@discr;
        let @flat=match @kind{
  `,n)&&shape(rest,`
        ;
        for (@i,@variant) in @variants.into_iter().enumerate(){
          let @variantTy{ref @name,@kind:_,@align:_,@size,ref @fields}=*@variant;
          let @indent=if !@flat{
            let @name=match @name.as_ref(){Some(@name)=>@name.to_string(),None=>@i.to_string(),};
            println!("*",@diff=@size-@discr);
            "*"
          }else{assert!(@i<1);"*"};
          @max=cmp::max(@max,@size);
          let mut @min=@discr;
          let mut @fields=@fields.clone();
          @fields.sort_by_key(|@f|(@f.@offset,@f.@size));
          for @field in @fields{
            let @fieldTy{@kind,ref @name,@offset,@size,@align,@typeName}=@field;
            if @offset>@min{let @pad=@offset-@min;println!("*");}
            if @offset<@min{print!("*");}
            else if @info.@packed||@offset==@min{print!("*");}
            else {print!("*");}
            if let Some(@typeName)=@typeName{println!("*");}else{println!();}
            @min=@offset+@size;
          }
        }
        match @overall.checked_sub(@max){
          None=>panic!("*"),
          Some(@diff 1..)=>println!("*"),
          Some(0)=>{}
        }
      }
    }`,n),"unsupported record report");
  const alternatives=groups(tokens.slice(start,end-1),n.dataTy,cases);
  const {print,set,sorted,info,description,overall,align,kind,variants,indent,discr,opt,max,flat,i,variant,
    name,size,fields,diff,min,field,offset,typeName,pad}=n;
  const [head,outer,tag,variantLine,tab,short,padLine,overlap,packed,aligned,typed,failure,ending]=values;
  const fieldVars=[indent,kind,name,size];
  const checkedValue=(expr:string)=>checked?"u64.check("+expr+")":"BigInt.asUintN(64, "+expr+")";
  for(const id of Object.values(n))binding(id);
  return `    ${print}() {
        using ${set} = this.${set}.borrow();
        const ${sorted} = ${set}.iter();
        ${sorted}.sort((a, b) => cmp.compare(b.${overall}, a.${overall}) || cmp.utf8(a.${description}, b.${description}));
        for (const ${info} of ${sorted}) {
            const { ${description}, ${overall}, ${align}, ${kind}, ${variants} } = ${info};
            println(${text(head,[description,overall,align])});
            const ${indent} = ${outer};
            let ${discr};
            if (${info}.${opt} !== None) {
                ${discr} = ${info}.${opt};
                println(${text(tag,[indent,discr])});
            } else ${discr} = 0n;
            let ${max} = ${discr};
            const ${flat} = match(${kind}, ${alternatives});
            for (let ${i} = 0; ${i} < ${variants}.length; ${i}++) {
                const ${variant} = ${variants}[${i}];
                const { ${name}, ${kind}: _, ${align}: __, ${size}, ${fields} } = ${variant};
                let $${indent};
                if (!${flat}) {
                    const ${name} = ${variant}.${name} ?? ${i}.toString();
                    const ${diff} = ${checkedValue(size+" - "+discr)};
                    println(${text(variantLine,[indent,name,diff])});
                    $${indent} = ${tab};
                } else {
                    assert(${i} < 1);
                    $${indent} = ${short};
                }
                ${max} = cmp.max(${max}, ${size});
                let ${min} = ${discr};
                const $${fields} = ${fields}.slice();
                $${fields}.sort((a, b) => cmp.compare(a.${offset}, b.${offset}) || cmp.compare(a.${size}, b.${size}));
                for (const ${field} of $${fields}) {
                    const { ${kind}: $${kind}, ${name}, ${offset}, ${size}, ${align}, ${typeName} } = ${field};
                    const ${indent} = $${indent}, ${kind} = display($${kind});
                    if (${offset} > ${min}) {
                        const ${pad} = ${offset} - ${min};
                        println(${text(padLine,[indent,pad])});
                    }
                    let line;
                    if (${offset} < ${min}) {
                        line = ${text(overlap,[...fieldVars,offset,align])};
                    } else if (${info}.${n.packed} || ${offset} === ${min}) {
                        line = ${text(packed,fieldVars)};
                    } else {
                        line = ${text(aligned,[...fieldVars,align])};
                    }
                    if (${typeName} !== None) {
                        println(line + ${text(typed,[typeName])});
                    } else {
                        println(line);
                    }
                    ${min} = ${checkedValue(offset+" + "+size)};
                }
            }
            const ${diff} = ${overall} - ${max};
            if (${diff} < 0n) panic(${text(failure,[max,overall])});
            if (${diff} > 0n) println(${text(ending,[indent,diff])});
        }
    }`;
}
