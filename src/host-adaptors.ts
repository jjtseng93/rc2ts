// Adapt external double-ended iterators without copying a whole projection
// chain. Each terminal operation pulls only as far as its first failed test.
export class DoubleEnded<T extends object> {
  constructor(private readonly source:{next_back():T|null}){}
  rev(){
    const source=this.source;
    return {
      take_while(test:(item:T)=>boolean){
        return {
          filter_map<U extends object>(map:(item:T)=>U|null){
            let done=false;
            return {
              min_by_key(key:(item:U)=>bigint){
                if(done)throw Error("iterator consumed");
                done=true;
                let best:U|null=null,min=0n;
                for(;;){
                  const item=source.next_back();
                  if(item===null||!test(item))return best;
                  const value=map(item);
                  if(value===null)continue;
                  const k=key(value);
                  if(best===null||k<min){min=k;best=value;}
                }
              }
            };
          }
        };
      }
    };
  }
}
export function matches(v:{tag:string},...tags:string[]){return tags.includes(v.tag);}
