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

fn main() {
    let mut counter = Counter { current: 1, end: 7 };
    let mut total = 0;
    while let Option::Some(n) = counter.next() {
        total += n;
    }
    println!("🌱 {} {}", total, counter.current);
}
