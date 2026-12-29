enum Option<T> { Some(T), None }

trait Iterator {
    type Item;
    fn next(&mut self) -> Option<Self::Item>;
}

struct Counter<T> { current: T, end: T }

impl Iterator for Counter<i32> {
    type Item = i32;
    fn next(&mut self) -> Option<Self::Item> {
        if self.current < self.end {
            let value = self.current;
            self.current += 1;
            Option::Some(value)
        } else {
            Option::None
        }
    }
}

fn sum_range(start: i32, stop: i32) {
    let mut counter = Counter { current: start, end: stop };
    let mut total = 0;
    while let Option::Some(n) = counter.next() {
        total += n;
    }
    println!("🌱 {} {}", total, counter.current);
}

fn main() {
    let start = std::env::args().nth(1).and_then(|s| s.parse::<i32>().ok()).unwrap_or(1);
    let stop = std::env::args().nth(2).and_then(|s| s.parse::<i32>().ok()).unwrap_or(7);
    sum_range(start, stop);
}

// @demo {"description":"從起點累加至終點之前，顯示總和與停止位置","defaults":"1 7"}
// @case {"args":[],"stdout":"🌱 21 7\n"}
// @case {"args":["6","4"],"stdout":"🌱 0 6\n"}
