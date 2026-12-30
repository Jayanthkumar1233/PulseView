import { StrictMode, useState, useTransition } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Link, Route, Routes, useNavigate } from 'react-router-dom';
import { QueryClient, QueryClientProvider, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import axios from 'axios';

const API = 'http://localhost:8080';
const http = axios.create({ baseURL: API });
const queries = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } });

function Products() {
  const client = useQueryClient();
  const [page, setPage] = useState(0);
  const [, startTransition] = useTransition();
  const { data } = useQuery({ queryKey: ['products', page], queryFn: async () => (await http.get('/api/products', { params: { page, size: 5 } })).data });
  const save = useMutation({
    mutationFn: (p) => http.put(`/api/products/${p.id}`, { ...p, stock: p.stock - 1 }),
    onSuccess: () => client.invalidateQueries({ queryKey: ['products'] }),
  });
  return (
    <section>
      <h2>Products</h2>
      <ul>{data?.content.map((p) => <li key={p.id}>{p.name}, {p.stock} left</li>)}</ul>
      <button id="next" onClick={() => setPage(page + 1)}>Next page</button>
      <button id="transition" onClick={() => startTransition(() => setPage(page + 1))}>Next page in a transition</button>
      <button id="reserve" onClick={() => save.mutate(data.content[0])}>Reserve one</button>
    </section>
  );
}

function OrderForm() {
  const navigate = useNavigate();
  const [customer, setCustomer] = useState('');
  const [error, setError] = useState('');
  const submit = async (e) => {
    e.preventDefault();
    try {
      await http.post('/api/orders', { customer, quantity: 1, productId: 1 });
      navigate('/orders');
    } catch (x) { setError(x.response?.data?.message ?? x.message); }
  };
  return (
    <form name="order" onSubmit={submit}>
      <label>Customer <input id="customer" value={customer} onChange={(e) => setCustomer(e.target.value)} /></label>
      <button id="order">Place order</button> <span>{error}</span>
    </form>
  );
}

function Orders() {
  const { data } = useQuery({ queryKey: ['orders'], queryFn: async () => (await http.get('/api/orders')).data });
  return <section><h2>Orders</h2><ul>{data?.map((o) => <li key={o.id}>{o.customer}</li>)}</ul><Link id="home" to="/">Back to shop</Link></section>;
}

/** Every way a request can go wrong or answer without JSON. */
const CASES = {
  badLogin: ['Wrong password', () => http.post('/api/login', { username: 'ada', password: 'wrong-pass' })],
  login: ['Sign in', () => http.post('/api/login', { username: 'ada', password: 'secret' })],
  forbidden: ['Admin page', () => http.get('/api/admin')],
  notFound: ['Unknown product', () => http.get('/api/products/999')],
  noRoute: ['Unknown address', () => http.get('/api/nothing-here')],
  crash: ['Server error', () => http.get('/api/report')],
  cors: ['No CORS header', () => http.get('/internal/stats')],
  offline: ['Server not running', () => fetch('http://localhost:8099/api/x')],
  timeout: ['Times out', () => http.get('/api/slow', { timeout: 400 })],
  noContent: ['Log out', () => http.post('/api/logout')],
  empty: ['Empty answer', () => http.get('/api/empty')],
  csv: ['CSV', () => http.get('/api/export')],
  pdf: ['PDF', () => http.get('/api/invoice', { responseType: 'blob' })],
  broken: ['Cut-off JSON', () => http.get('/api/broken')],
};
const Cases = () => <p>{Object.entries(CASES).map(([id, [name, run]]) => <button key={id} id={id} onClick={() => run().catch(() => {})}>{name}</button>)}</p>;

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <QueryClientProvider client={queries}>
      <BrowserRouter>
        <h1>React shop</h1>
        <Routes><Route path="/" element={<><Products /><OrderForm /><Cases /></>} /><Route path="/orders" element={<Orders />} /></Routes>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
