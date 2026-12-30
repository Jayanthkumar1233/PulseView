package com.example.shop;

import jakarta.validation.Valid;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

@RestController
public class ShopController {
    public record Product(long id, String name, BigDecimal price, int stock) {}
    public record PageOf<T>(List<T> content, int number, int size, int totalElements, int totalPages) {}
    public record OrderRequest(@NotBlank String customer, @Min(1) int quantity, long productId) {}
    public record Order(long id, String customer, int quantity, long productId, String status) {}
    public record Login(String username, String password) {}

    private final List<Product> products = new CopyOnWriteArrayList<>();
    private final List<Order> orders = new CopyOnWriteArrayList<>();

    ShopController() {
        for (int i = 1; i <= 12; i++) products.add(new Product(i, "Product " + i, new BigDecimal(i + ".99"), 10));
    }

    @GetMapping("/api/products")
    PageOf<Product> list(@RequestParam(defaultValue = "0") int page, @RequestParam(defaultValue = "5") int size) {
        int from = Math.min(page * size, products.size()), to = Math.min(from + size, products.size());
        return new PageOf<>(new ArrayList<>(products.subList(from, to)), page, size, products.size(), (products.size() + size - 1) / size);
    }

    @GetMapping("/api/products/{id}")
    Product one(@PathVariable long id) {
        return products.stream().filter(p -> p.id() == id).findFirst()
            .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "No product " + id));
    }

    @PutMapping("/api/products/{id}")
    Product update(@PathVariable long id, @RequestBody Product p) {
        one(id);
        Product saved = new Product(id, p.name(), p.price(), p.stock());
        products.replaceAll(x -> x.id() == id ? saved : x);
        return saved;
    }

    @GetMapping("/api/orders")
    List<Order> orders() { return orders; }

    @PostMapping("/api/orders")
    @ResponseStatus(HttpStatus.CREATED)
    Order order(@Valid @RequestBody OrderRequest r) {
        Order o = new Order(orders.size() + 1, r.customer(), r.quantity(), r.productId(), "NEW");
        orders.add(o);
        return o;
    }

    @PostMapping("/api/login")
    Map<String, String> login(@RequestBody Login l) {
        if (!"secret".equals(l.password())) throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Bad credentials");
        return Map.of("user", l.username(), "accessToken", "jwt-value-that-must-stay-hidden");
    }

    @PostMapping("/api/logout")
    ResponseEntity<Void> logout() { return ResponseEntity.noContent().build(); }

    @GetMapping("/api/empty")
    ResponseEntity<Void> empty() { return ResponseEntity.ok().build(); }

    @GetMapping("/api/admin")
    void admin() { throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Admins only"); }

    @GetMapping("/api/report")
    void report() { throw new IllegalStateException("Report database is down"); }

    @GetMapping("/api/slow")
    Map<String, Boolean> slow() throws InterruptedException { Thread.sleep(3000); return Map.of("ok", true); }

    @GetMapping(value = "/api/export", produces = "text/csv")
    String csv() { return "id,name\n1,Product 1\n"; }

    @GetMapping(value = "/api/invoice", produces = MediaType.APPLICATION_PDF_VALUE)
    byte[] pdf() { return new byte[] {0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37, 0, 1, 2}; }

    @GetMapping(value = "/api/broken", produces = MediaType.APPLICATION_JSON_VALUE)
    ResponseEntity<byte[]> broken() { return ResponseEntity.ok("{\"items\":[1,2".getBytes()); }

    @GetMapping("/internal/stats")
    Map<String, Integer> stats() { return Map.of("visits", 1); }
}
