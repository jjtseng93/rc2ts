enum Option<T> {
    Some(T),
    None,
}

enum Result<T, E> {
    Ok(T),
    Err(E),
}

struct Batch<T, const N: usize> {
    data: [T; N],
}

impl<T: Copy, const N: usize> Batch<T, N> {
    fn first(&self) -> T { self.data[0] }
    fn count(&self) -> usize { N }
}

trait Twice {
    fn twice(&self) -> Self;
}

impl Twice for i32 {
    fn twice(&self) -> i32 { *self * 2 }
}

fn apply<T: Twice>(x: T) -> T { x.twice() }
fn id<T>(x: T) -> T { x }

fn summarize(base: i32, extra: i32) {
    let batch = Batch { data: [base, extra] };
    let a = Option::Some(batch.first());
    let b: Result<i32, i32> = Result::Err(extra);
    let x = match a { Option::Some(n) => n, Option::None => 0 };
    let y = match b { Result::Ok(n) => n, Result::Err(e) => e };
    println!("🦀 {} {}", apply(id(x)) + y, id(batch.count()));
}

fn main() {
    let base = std::env::args().nth(1).and_then(|s| s.parse::<i32>().ok()).unwrap_or(20);
    let extra = std::env::args().nth(2).and_then(|s| s.parse::<i32>().ok()).unwrap_or(2);
    summarize(base, extra);
}

// @demo {"description":"第一個值加倍再加第二個值，顯示批次長度","defaults":"20 2"}
// @case {"args":[],"stdout":"🦀 42 2\n"}
// @case {"args":["6","4"],"stdout":"🦀 16 2\n"}
