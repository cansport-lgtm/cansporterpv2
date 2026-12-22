import React, { useState, useEffect, useMemo, useRef } from "react";
import { toBlob } from "html-to-image";
import { useLocation, useNavigate } from "react-router-dom";
import { ERPLayout } from "@/components/layout/ERPLayout";
import { PageHeader } from "@/components/shared/PageHeader";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SearchableSelect } from "@/components/shared/SearchableSelect";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { PdfLogoThumb } from "@/components/planning/PdfLogoThumb";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useSalesOrdersList, SALES_ORDER_PERIOD_OPTIONS, type SalesOrderPeriod, type SalesOrderLine } from "@/hooks/useSalesOrdersList";
import { SalesOrdersListFooter } from "@/components/sales/SalesOrdersListFooter";
import { toast } from "sonner";
import { Plus, Trash2, Search, Eye, Pencil, ChevronDown, ChevronRight, Factory, Share2 } from "lucide-react";
import { OrderMaterialCheckButton, toastMaterialCheckResult } from "@/components/materials/OrderMaterialCheck";
import { useAuth } from "@/contexts/AuthContext";
import { format } from "date-fns";
import { DispatchProgress } from "@/components/sales/DispatchProgress";
import { useIsMobile } from "@/hooks/use-mobile";
import { MobileSalesOrderForm } from "@/components/sales/MobileSalesOrderForm";
import { getInvoicesLockingOrderItems } from "@/lib/sales/getInvoicesLockingOrderItems";
import { OrderLogoField, LogoImage, resolveOrderLogo, type OrderLogoMode } from "@/components/sales/OrderLogoField";
import { AutoCodeField } from "@/components/shared/AutoCodeField";

const STATUS_COLORS: Record<string, string> = {
  draft: 'bg-slate-500',
  confirmed: 'bg-blue-500',
  in_production: 'bg-amber-500',
  ready: 'bg-cyan-500',
  partially_dispatched: 'bg-purple-500',
  dispatched: 'bg-green-500',
  delivered: 'bg-emerald-600',
  completed: 'bg-teal-600',
  cancelled: 'bg-red-500',
};

export default function SalesOrdersPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user, roles, hasModulePermission } = useAuth();
  const isMobile = useIsMobile();
  const location = useLocation();
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [period, setPeriod] = useState<SalesOrderPeriod>('90');
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [viewOrder, setViewOrder] = useState<any>(null);
  const [editingOrder, setEditingOrder] = useState<any>(null);
  const [expandedOrders, setExpandedOrders] = useState<Set<string>>(new Set());
  const [isAddProductOpen, setIsAddProductOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<{ id: string; code: string; name: string; description: string } | null>(null);
  const [newProduct, setNewProduct] = useState({ code: '', name: '', description: '' });
  const [formData, setFormData] = useState({
    customer_id: '',
    order_date: format(new Date(), 'yyyy-MM-dd'),
    required_date: '',
    discount_percent: '0',
    payment_terms: '',
    shipping_address: '',
    notes: '',
    logo_mode: 'customer' as OrderLogoMode,
    logo_file: null as File | null,
    items: [] as Array<{
      id?: string;
      dispatched?: number;
      product_id: string;
      grade_id: string;
      quantity_dozens: string;
      price_per_dozen: string;
      remarks: string;
    }>,
  });

  const canCreate = hasModulePermission('sales', 'create');
  const canEdit = hasModulePermission('sales', 'edit');
  const canDelete = hasModulePermission('sales', 'delete');
  const isSuperAdmin = roles.some((r) => r.role === 'super_admin');

  // Super admin can edit an order at any time; everyone else with edit rights only
  // within 2 hours of creation, and only until it starts dispatching / closes.
  const EDIT_WINDOW_MS = 2 * 60 * 60 * 1000;
  const NON_EDITABLE_STATUSES = ['partially_dispatched', 'dispatched', 'delivered', 'completed', 'cancelled'];
  const canEditOrder = (order: any) => {
    if (isSuperAdmin) return true;
    if (!canEdit || NON_EDITABLE_STATUSES.includes(order.status)) return false;
    return Date.now() - new Date(order.created_at).getTime() <= EDIT_WINDOW_MS;
  };

  // Handle navigation state to open new order dialog
  useEffect(() => {
    if (location.state?.openNewOrder && canCreate) {
      setIsDialogOpen(true);
      // Clear the state to prevent reopening on refresh
      window.history.replaceState({}, document.title);
    }
  }, [location.state, canCreate]);

  // Orders for the current window (search / status / period), with their
  // lines embedded. Filtering and paging happen server-side.
  const {
    orders,
    total: totalOrders,
    isLoading,
    isFetching,
    hasMore,
    loadMore,
    isSearching,
  } = useSalesOrdersList({ segment: 'private_label', search: searchTerm, status: statusFilter, period });

  // Primary customer logo (Customer Logo Portal) for the order being viewed
  const orderShareRef = useRef<HTMLDivElement>(null);
  const [sharing, setSharing] = useState(false);

  const handleShareWhatsApp = async () => {
    if (!orderShareRef.current || !viewOrder) return;
    setSharing(true);
    try {
      const opts = { pixelRatio: 2, backgroundColor: '#ffffff', filter: (n: HTMLElement) => !(n.dataset && n.dataset.noShare) };
      let blob: Blob | null;
      try {
        blob = await toBlob(orderShareRef.current, opts);
      } catch {
        // Logo may be cross-origin; retry without images
        blob = await toBlob(orderShareRef.current, { ...opts, filter: (n: HTMLElement) => !(n.dataset && n.dataset.noShare) && n.tagName !== 'IMG' });
      }
      if (!blob) throw new Error('Could not create image');
      const fileName = `${viewOrder.order_number}.jpg`;
      // Convert PNG blob to JPEG
      const img = await createImageBitmap(blob);
      const canvas = document.createElement('canvas');
      canvas.width = img.width; canvas.height = img.height;
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0);
      const jpeg: Blob = await new Promise((res, rej) => canvas.toBlob(b => b ? res(b) : rej(new Error('JPEG failed')), 'image/jpeg', 0.92));
      const file = new File([jpeg], fileName, { type: 'image/jpeg' });
      const text = `Sales Order ${viewOrder.order_number}`;
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], text, title: text });
      } else {
        const url = URL.createObjectURL(jpeg);
        const a = document.createElement('a');
        a.href = url; a.download = fileName; a.click();
        URL.revokeObjectURL(url);
        window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank');
        toast.info('Image downloaded - attach it in WhatsApp');
      }
    } catch (e: any) {
      if (e?.name !== 'AbortError') toast.error('Failed to share: ' + (e?.message || 'unknown error'));
    } finally {
      setSharing(false);
    }
  };

  const { data: viewLogoUrl } = useQuery({
    queryKey: ['order-customer-logo', viewOrder?.customer_id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('customer_logos')
        .select('logo_url, is_primary')
        .eq('customer_id', viewOrder.customer_id)
        .order('is_primary', { ascending: false })
        .order('created_at', { ascending: true })
        .limit(1);
      if (error) throw error;
      return data?.[0]?.logo_url ?? null;
    },
    enabled: !!viewOrder?.customer_id,
  });

  // Logo printed on the order: its own choice, else (older orders) the customer's logo.
  const viewLogo: string | null = viewOrder
    ? viewOrder.logo_mode === 'none'
      ? null
      : viewOrder.logo_mode === 'upload' || (viewOrder.logo_mode === 'customer' && viewOrder.logo_url)
        ? viewOrder.logo_url
        : (viewLogoUrl || viewOrder.customers?.logo_url || null)
    : null;

  // Fetch order items for viewing
  const { data: orderItems } = useQuery({
    queryKey: ['sales-order-items', viewOrder?.id],
    queryFn: async () => {
      if (!viewOrder?.id) return [];
      const { data, error } = await supabase
        .from('sales_order_items')
        .select(`
          *,
          products(code, name),
          grades(code, name)
        `)
        .eq('order_id', viewOrder.id);

      if (error) throw error;
      return data;
    },
    enabled: !!viewOrder?.id,
  });

  const toggleExpand = (orderId: string) => {
    setExpandedOrders(prev => {
      const next = new Set(prev);
      if (next.has(orderId)) next.delete(orderId);
      else next.add(orderId);
      return next;
    });
  };

  // Lines come embedded on each order row; index them once per result set.
  const itemsByOrder = useMemo(() => {
    const map = new Map<string, SalesOrderLine[]>();
    for (const order of orders) map.set(order.id, order.sales_order_items || []);
    return map;
  }, [orders]);

  const getOrderItems = (orderId: string): SalesOrderLine[] => itemsByOrder.get(orderId) || [];

  // Fetch customers (private label only)
  const { data: customers } = useQuery({
    queryKey: ['customers-private-label-active'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('customers')
        .select('id, code, name, address, payment_terms, billing_customer')
        .eq('is_active', true)
        .eq('sales_segment', 'private_label')
        .order('name');
      if (error) throw error;
      return data;
    },
  });

  // Fetch products
  const { data: products } = useQuery({
    queryKey: ['products-active'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('products')
        .select('id, code, name, standard_selling_price')
        .eq('is_active', true)
        .order('name');
      if (error) throw error;
      return data;
    },
  });

  // Products the super admin chose for private label orders. Empty list = not restricted yet.
  const { data: allowedProductIds } = useQuery({
    queryKey: ['private-label-order-products'],
    queryFn: async () => {
      const { data, error } = await supabase.from('private_label_order_products').select('product_id');
      if (error) throw error;
      return (data ?? []).map(r => r.product_id);
    },
  });
  const orderProducts = useMemo(() => {
    if (!allowedProductIds || allowedProductIds.length === 0) return products;
    const allowed = new Set(allowedProductIds);
    // Keep products already on the order being edited, even if later removed from the list.
    formData.items.forEach(i => { if (i.id && i.product_id) allowed.add(i.product_id); });
    return products?.filter(p => allowed.has(p.id));
  }, [products, allowedProductIds, formData.items]);

  // Fetch grades
  const { data: allGrades } = useQuery({
    queryKey: ['grades-active'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('grades')
        .select('id, code, name')
        .eq('is_active', true)
        .order('name');
      if (error) throw error;
      return data;
    },
  });

  // Grades the super admin chose for private label orders. Empty list = not restricted yet.
  const { data: allowedGradeIds } = useQuery({
    queryKey: ['private-label-order-grades'],
    queryFn: async () => {
      const { data, error } = await supabase.from('private_label_order_grades').select('grade_id');
      if (error) throw error;
      return (data ?? []).map(r => r.grade_id);
    },
  });
  const grades = useMemo(() => {
    if (!allowedGradeIds || allowedGradeIds.length === 0) return allGrades;
    const allowed = new Set(allowedGradeIds);
    // Keep grades already on the order being edited, even if later removed from the list.
    formData.items.forEach(i => { if (i.id && i.grade_id) allowed.add(i.grade_id); });
    return allGrades?.filter(g => allowed.has(g.id));
  }, [allGrades, allowedGradeIds, formData.items]);

  // Fetch customer pricing
  const { data: customerPricing } = useQuery({
    queryKey: ['customer-pricing', formData.customer_id],
    queryFn: async () => {
      if (!formData.customer_id) return [];
      const { data, error } = await supabase
        .from('customer_pricing')
        .select('*')
        .eq('customer_id', formData.customer_id)
        .eq('is_active', true);
      if (error) throw error;
      return data;
    },
    enabled: !!formData.customer_id,
  });

  // Save mutation
  const saveMutation = useMutation({
    mutationFn: async (data: typeof formData) => {
      const totalAmount = data.items.reduce((sum, item) => {
        return sum + (parseFloat(item.quantity_dozens) || 0) * (parseFloat(item.price_per_dozen) || 0);
      }, 0);
      const discountPercent = parseFloat(data.discount_percent) || 0;
      const netAmount = totalAmount * (1 - discountPercent / 100);

      const logo = await resolveOrderLogo(data.logo_mode, data.customer_id, data.logo_file);

      // Insert order
      const { data: newOrder, error: orderError } = await supabase
        .from('sales_orders')
        .insert({
          order_number: '', // Will be auto-generated
          customer_id: data.customer_id,
          order_date: data.order_date,
          required_date: data.required_date || null,
          discount_percent: discountPercent,
          total_amount: totalAmount,
          net_amount: netAmount,
          payment_terms: data.payment_terms || null,
          shipping_address: data.shipping_address || null,
          notes: data.notes || null,
          logo_mode: logo.logo_mode,
          logo_url: logo.logo_url,
          created_by: user?.id,
          status: 'draft',
          sales_segment: 'private_label',
        })
        .select()
        .single();

      if (orderError) throw orderError;

      // Insert items
      if (data.items.length > 0) {
        const items = data.items.map(item => ({
          order_id: newOrder.id,
          product_id: item.product_id || null,
          grade_id: item.grade_id || null,
          packing_type: null,
          quantity_dozens: parseFloat(item.quantity_dozens) || 0,
          price_per_dozen: parseFloat(item.price_per_dozen) || 0,
          amount: (parseFloat(item.quantity_dozens) || 0) * (parseFloat(item.price_per_dozen) || 0),
          remarks: item.remarks || null,
        }));

        const { error: itemsError } = await supabase
          .from('sales_order_items')
          .insert(items);

        if (itemsError) throw itemsError;
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['sales-orders'] });
      toast.success('Order created');
      handleCloseDialog();
    },
    onError: (error: Error) => {
      toast.error(error.message);
    },
  });

  // Update an existing order (header + lines)
  const updateMutation = useMutation({
    mutationFn: async ({ id, data }: { id: string; data: typeof formData }) => {
      const order = editingOrder;
      if (!order || !canEditOrder(order)) {
        throw new Error('This order can no longer be edited.');
      }
      const lines = data.items.filter(i => i.product_id && (parseFloat(i.quantity_dozens) || 0) > 0);
      const keepIds = lines.filter(i => i.id).map(i => i.id!);
      const existing = (order.sales_order_items || []) as Array<{ id: string; quantity_dispatched: number | null }>;
      const deleteIds = existing.map(i => i.id).filter(eid => !keepIds.includes(eid));

      // Dispatched lines are frozen: they cannot be removed or cut below what already left.
      const dispatchedRemoved = existing.find(i => deleteIds.includes(i.id) && (i.quantity_dispatched || 0) > 0);
      if (dispatchedRemoved) throw new Error('A line that is already dispatched cannot be removed.');
      const tooLow = lines.find(i => i.id && (parseFloat(i.quantity_dozens) || 0) < (i.dispatched || 0));
      if (tooLow) throw new Error('A line cannot be reduced below the quantity already dispatched.');
      if (deleteIds.length > 0) {
        const locking = await getInvoicesLockingOrderItems(deleteIds);
        if (locking.length > 0) {
          throw new Error(`Cannot remove these items: already invoiced (${locking.join(', ')}). Cancel/reverse the invoice(s) first.`);
        }
      }

      const totalAmount = lines.reduce((sum, i) => sum + (parseFloat(i.quantity_dozens) || 0) * (parseFloat(i.price_per_dozen) || 0), 0);
      const discountPercent = parseFloat(data.discount_percent) || 0;
      const logo = await resolveOrderLogo(data.logo_mode, data.customer_id, data.logo_file, order.logo_mode === 'upload' ? order.logo_url : null);

      const { error } = await supabase
        .from('sales_orders')
        .update({
          customer_id: data.customer_id,
          order_date: data.order_date,
          required_date: data.required_date || null,
          discount_percent: discountPercent,
          total_amount: totalAmount,
          net_amount: totalAmount * (1 - discountPercent / 100),
          payment_terms: data.payment_terms || null,
          shipping_address: data.shipping_address || null,
          notes: data.notes || null,
          logo_mode: logo.logo_mode,
          logo_url: logo.logo_url,
        })
        .eq('id', id);
      if (error) throw error;

      if (deleteIds.length > 0) {
        const { error: delError } = await supabase.from('sales_order_items').delete().in('id', deleteIds);
        if (delError) throw delError;
      }
      for (const item of lines) {
        const qty = parseFloat(item.quantity_dozens) || 0;
        const rate = parseFloat(item.price_per_dozen) || 0;
        const row = {
          product_id: item.product_id,
          grade_id: item.grade_id || null,
          quantity_dozens: qty,
          price_per_dozen: rate,
          amount: qty * rate,
          remarks: item.remarks || null,
        };
        const { error: itemError } = item.id
          ? await supabase.from('sales_order_items').update(row).eq('id', item.id)
          : await supabase.from('sales_order_items').insert({ ...row, order_id: id, packing_type: null });
        if (itemError) throw itemError;
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['sales-orders'] });
      queryClient.invalidateQueries({ queryKey: ['sales-order-items'] });
      toast.success('Order updated');
      handleCloseDialog();
    },
    onError: (error: Error) => {
      toast.error(error.message);
    },
  });

  // Status update mutation
  const statusMutation = useMutation({
    mutationFn: async ({ id, status }: { id: string; status: string }) => {
      const { error } = await supabase
        .from('sales_orders')
        .update({ status })
        .eq('id', id);
      if (error) throw error;
    },
    onSuccess: (_data, vars) => {
      queryClient.invalidateQueries({ queryKey: ['sales-orders'] });
      toast.success('Status updated');
      // The stock check ran in the database on confirm; warn the confirmer.
      if (vars.status === 'confirmed') void toastMaterialCheckResult('sales_order', vars.id);
    },
    onError: (error: Error) => {
      toast.error(error.message);
    },
  });

  // Delete mutation
  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase
        .from('sales_orders')
        .delete()
        .eq('id', id);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['sales-orders'] });
      toast.success('Order deleted');
    },
    onError: (error: Error) => {
      toast.error(error.message);
    },
  });

  // Add product mutation
  const addProductMutation = useMutation({
    mutationFn: async (productData: typeof newProduct) => {
      // Code is assigned by the database (trg_00_auto_code) on insert.
      const { data, error } = await supabase
        .from('products')
        .insert({
          code: '',
          name: productData.name,
          description: productData.description || null,
          is_active: true,
        })
        .select()
        .single();
      if (error) throw error;
      return data;
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['products-active'] });
      toast.success('Product added');
      setIsAddProductOpen(false);
      setNewProduct({ code: '', name: '', description: '' });
    },
    onError: (error: Error) => {
      toast.error(error.message);
    },
  });

  // Edit product mutation
  const editProductMutation = useMutation({
    mutationFn: async (productData: { id: string; code: string; name: string; description: string }) => {
      const { error } = await supabase
        .from('products')
        .update({
          name: productData.name,
          description: productData.description || null,
        })
        .eq('id', productData.id);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['products-active'] });
      toast.success('Product updated');
      setEditingProduct(null);
    },
    onError: (error: Error) => {
      toast.error(error.message);
    },
  });

  // Delete product mutation
  const deleteProductMutation = useMutation({
    mutationFn: async (productId: string) => {
      const { error } = await supabase
        .from('products')
        .update({ is_active: false })
        .eq('id', productId);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['products-active'] });
      toast.success('Product deleted');
    },
    onError: (error: Error) => {
      toast.error(error.message);
    },
  });

  const handleCloseDialog = () => {
    setIsDialogOpen(false);
    setEditingOrder(null);
    setFormData({
      customer_id: '',
      order_date: format(new Date(), 'yyyy-MM-dd'),
      required_date: '',
      discount_percent: '0',
      payment_terms: '',
      shipping_address: '',
      notes: '',
      logo_mode: 'customer',
      logo_file: null,
      items: [],
    });
  };

  const handleOpenEdit = (order: any) => {
    if (!canEditOrder(order)) {
      toast.error('Orders can only be edited within 2 hours of creation.');
      return;
    }
    const lines = ((order.sales_order_items || []) as any[]).map((item) => ({
      id: item.id as string,
      dispatched: Number(item.quantity_dispatched) || 0,
      product_id: item.product_id || '',
      grade_id: item.grade_id || '',
      quantity_dozens: String(item.quantity_dozens ?? ''),
      price_per_dozen: String(item.price_per_dozen ?? ''),
      remarks: item.remarks || '',
    }));
    setFormData({
      customer_id: order.customer_id,
      order_date: order.order_date,
      required_date: order.required_date || '',
      discount_percent: String(order.discount_percent ?? 0),
      payment_terms: order.payment_terms || '',
      shipping_address: order.shipping_address || '',
      notes: order.notes || '',
      logo_mode: (order.logo_mode as OrderLogoMode) || 'customer',
      logo_file: null,
      items: lines,
    });
    setEditingOrder(order);
    setIsDialogOpen(true);
  };

  const handleCustomerChange = (customerId: string) => {
    const customer = customers?.find(c => c.id === customerId);
    setFormData({
      ...formData,
      customer_id: customerId,
      shipping_address: customer?.address || '',
      payment_terms: customer?.payment_terms?.toString() || '',
    });
  };

  const addItem = () => {
    setFormData({
      ...formData,
      items: [
        ...formData.items,
        { product_id: '', grade_id: '', quantity_dozens: '', price_per_dozen: '', remarks: '' },
      ],
    });
  };

  const removeItem = (index: number) => {
    setFormData({
      ...formData,
      items: formData.items.filter((_, i) => i !== index),
    });
  };

  const updateItem = (index: number, field: string, value: string) => {
    const newItems = [...formData.items];
    newItems[index] = { ...newItems[index], [field]: value };

    // Auto-fill price: customer-specific price wins; otherwise fall back to the
    // product's standard selling price so lines are never left at Rs. 0.
    if (field === 'product_id' && value) {
      const pricing = customerPricing?.find(p => p.product_id === value);
      if (pricing) {
        newItems[index].price_per_dozen = pricing.price_per_dozen.toString();
      } else {
        const product = products?.find(p => p.id === value);
        const stdPrice = Number((product as any)?.standard_selling_price) || 0;
        if (stdPrice > 0) {
          newItems[index].price_per_dozen = stdPrice.toString();
        }
      }
    }

    setFormData({ ...formData, items: newItems });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.customer_id) {
      toast.error('Please select a customer');
      return;
    }
    // Billing customer is optional for private label for now — warn, don't block.
    const selectedCustomer = customers?.find(c => c.id === formData.customer_id);
    if (!(selectedCustomer?.billing_customer || '').trim()) {
      toast.warning(
        `"${selectedCustomer?.name || 'This customer'}" has no Billing Customer set. ` +
        `Set it on the Customers page so billing knows who to invoice.`
      );
    }
    if (formData.items.length === 0) {
      toast.error('Please add at least one item');
      return;
    }
    // Block zero-price lines — a priced quantity with no price posts COGS but no
    // revenue/AR at dispatch. Set a Standard Selling Price on the product or a
    // Customer Price to auto-fill, or enter a price manually.
    const zeroPriced = formData.items.find(
      (item) => (parseFloat(item.quantity_dozens) || 0) > 0 && !((parseFloat(item.price_per_dozen) || 0) > 0)
    );
    if (zeroPriced) {
      toast.error('Each item must have a price greater than zero (Rs. 0 not allowed).');
      return;
    }
    if (editingOrder) updateMutation.mutate({ id: editingOrder.id, data: formData });
    else saveMutation.mutate(formData);
  };

  const calculateTotal = () => {
    const total = formData.items.reduce((sum, item) => {
      return sum + (parseFloat(item.quantity_dozens) || 0) * (parseFloat(item.price_per_dozen) || 0);
    }, 0);
    const discount = parseFloat(formData.discount_percent) || 0;
    return total * (1 - discount / 100);
  };

  // Search, status and period are applied by the query itself.
  const filteredOrders = orders;

  return (
    <ERPLayout>
      <div className="space-y-6">
        <PageHeader 
          title="Private Label Sales Order" 
          description="Manage customer sales orders"
        />

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0">
            <CardTitle className="text-lg">Order List</CardTitle>
            <div className="flex items-center gap-4">
              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  placeholder="Search orders..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  className="pl-9 w-48"
                />
              </div>
              <Select value={statusFilter} onValueChange={setStatusFilter}>
                <SelectTrigger className="w-40">
                  <SelectValue placeholder="Status" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Status</SelectItem>
                  <SelectItem value="draft">Draft</SelectItem>
                  <SelectItem value="confirmed">Confirmed</SelectItem>
                  <SelectItem value="in_production">In Production</SelectItem>
                  <SelectItem value="ready">Ready</SelectItem>
                  <SelectItem value="partially_dispatched">Partially Dispatched</SelectItem>
                  <SelectItem value="dispatched">Dispatched</SelectItem>
                  <SelectItem value="delivered">Delivered</SelectItem>
                  <SelectItem value="completed">Completed</SelectItem>
                  <SelectItem value="cancelled">Cancelled</SelectItem>
                </SelectContent>
              </Select>
              <Select value={period} onValueChange={(v) => setPeriod(v as SalesOrderPeriod)} disabled={isSearching}>
                <SelectTrigger className="w-40" title={isSearching ? 'Search looks across all time' : undefined}>
                  <SelectValue placeholder="Period" />
                </SelectTrigger>
                <SelectContent>
                  {SALES_ORDER_PERIOD_OPTIONS.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>{opt.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {canCreate && (
                <>
                  {/* Mobile: Full-screen form */}
                  {isMobile && isDialogOpen && (
                    <MobileSalesOrderForm
                      formData={formData}
                      setFormData={setFormData}
                      customers={customers}
                      products={orderProducts}
                      grades={grades}
                      customerPricing={customerPricing}
                      onSubmit={handleSubmit}
                      onCancel={handleCloseDialog}
                      isPending={saveMutation.isPending || updateMutation.isPending}
                      isEditing={!!editingOrder}
                      existingLogoUrl={editingOrder?.logo_mode === 'upload' ? editingOrder.logo_url : null}
                      onAddProduct={() => setIsAddProductOpen(true)}
                    />
                  )}

                  {/* Mobile: Button to open form */}
                  {isMobile && !isDialogOpen && (
                    <Button onClick={() => setIsDialogOpen(true)}>
                      <Plus className="h-4 w-4 mr-2" />
                      New Order
                    </Button>
                  )}

                  {/* Desktop: Dialog form */}
                  {!isMobile && (
                    <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
                      <DialogTrigger asChild>
                        <Button onClick={handleCloseDialog}>
                          <Plus className="h-4 w-4 mr-2" />
                          New Order
                        </Button>
                      </DialogTrigger>
                      <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto">
                        <DialogHeader>
                          <DialogTitle>{editingOrder ? `Edit Sales Order - ${editingOrder.order_number}` : 'New Sales Order'}</DialogTitle>
                        </DialogHeader>
                        <form onSubmit={handleSubmit} className="space-y-4">
                          {/* Customer and Dates - Responsive Grid */}
                          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                            <div className="space-y-2 sm:col-span-2 lg:col-span-1">
                              <Label>Customer *</Label>
                              <SearchableSelect value={formData.customer_id} onValueChange={handleCustomerChange} placeholder="Select customer" options={(customers ?? []).map((c) => ({ value: c.id, label: c.name, secondary: c.code, search: c.code }))} />
                              {formData.customer_id && (() => {
                                const billing = customers?.find(c => c.id === formData.customer_id)?.billing_customer;
                                return billing ? (
                                  <p className="text-xs text-blue-600 font-medium">Billing: {billing}</p>
                                ) : (
                                  <p className="text-xs text-amber-600">No billing customer set</p>
                                );
                              })()}
                            </div>
                            <div className="space-y-2">
                              <Label>Order Date</Label>
                              <Input
                                type="date"
                                value={formData.order_date}
                                onChange={(e) => setFormData({ ...formData, order_date: e.target.value })}
                              />
                            </div>
                            <div className="space-y-2">
                              <Label>Required Date</Label>
                              <Input
                                type="date"
                                value={formData.required_date}
                                onChange={(e) => setFormData({ ...formData, required_date: e.target.value })}
                              />
                            </div>
                            <div className="space-y-2">
                              <Label>Discount %</Label>
                              <Input
                                type="number"
                                min="0"
                                max="100"
                                step="0.5"
                                value={formData.discount_percent}
                                onChange={(e) => setFormData({ ...formData, discount_percent: e.target.value })}
                              />
                            </div>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                            <div className="space-y-2">
                              <Label>Payment Terms (Days)</Label>
                              <Input
                                value={formData.payment_terms}
                                onChange={(e) => setFormData({ ...formData, payment_terms: e.target.value })}
                              />
                            </div>
                            <div className="space-y-2">
                              <Label>Shipping Address</Label>
                              <Textarea
                                value={formData.shipping_address}
                                onChange={(e) => setFormData({ ...formData, shipping_address: e.target.value })}
                                rows={2}
                              />
                            </div>
                          </div>

                          <OrderLogoField
                            customerId={formData.customer_id}
                            customerName={customers?.find(c => c.id === formData.customer_id)?.name}
                            mode={formData.logo_mode}
                            file={formData.logo_file}
                            existingUrl={editingOrder?.logo_mode === 'upload' ? editingOrder.logo_url : null}
                            onChange={(logo_mode, logo_file) => setFormData({ ...formData, logo_mode, logo_file })}
                          />

                          {/* Items */}
                          <div className="space-y-2">
                            <div className="flex items-center justify-between">
                              <Label>Order Items</Label>
                              <Button 
                                type="button" 
                                variant="default" 
                                size="sm" 
                                onClick={addItem}
                              >
                                <Plus className="h-4 w-4 mr-1" /> Add Item
                              </Button>
                            </div>
                            
                            <div className="border rounded-lg overflow-hidden">
                              <Table>
                                <TableHeader>
                                  <TableRow>
                                    <TableHead>Product</TableHead>
                                    <TableHead>Grade</TableHead>
                                    <TableHead>Qty (Dz)</TableHead>
                                    <TableHead>Price/Dz</TableHead>
                                    <TableHead>Amount</TableHead>
                                    <TableHead></TableHead>
                                  </TableRow>
                                </TableHeader>
                                <TableBody>
                                  {formData.items.length === 0 ? (
                                    <TableRow>
                                      <TableCell colSpan={6} className="text-center py-4 text-muted-foreground">
                                        No items added
                                      </TableCell>
                                    </TableRow>
                                  ) : (
                                    formData.items.map((item, index) => (
                                      <TableRow key={index}>
                                        <TableCell>
                                          <div className="flex items-center gap-1">
                                            <Select value={item.product_id} onValueChange={(v) => updateItem(index, 'product_id', v)}>
                                              <SelectTrigger className="w-48">
                                                <SelectValue placeholder="Select Product" />
                                              </SelectTrigger>
                                              <SelectContent className="min-w-[200px]">
                                                {orderProducts?.map((p) => (
                                                  <SelectItem key={p.id} value={p.id}>{p.code} - {p.name}</SelectItem>
                                                ))}
                                              </SelectContent>
                                            </Select>
                                            <Button 
                                              type="button" 
                                              variant="ghost" 
                                              size="icon" 
                                              className="h-8 w-8 shrink-0"
                                              onClick={() => setIsAddProductOpen(true)}
                                            >
                                              <Plus className="h-4 w-4" />
                                            </Button>
                                          </div>
                                        </TableCell>
                                        <TableCell>
                                          <Select
                                            value={item.grade_id || 'none'}
                                            onValueChange={(v) => updateItem(index, 'grade_id', v === 'none' ? '' : v)}
                                          >
                                            <SelectTrigger className="w-32">
                                              <SelectValue placeholder="Grade" />
                                            </SelectTrigger>
                                            <SelectContent>
                                              <SelectItem value="none">No grade</SelectItem>
                                              {grades?.map((g) => (
                                                <SelectItem key={g.id} value={g.id}>{g.code || g.name}</SelectItem>
                                              ))}
                                            </SelectContent>
                                          </Select>
                                        </TableCell>
                                        <TableCell>
                                          <Input
                                            type="number"
                                            min="0"
                                            step="0.01"
                                            value={item.quantity_dozens}
                                            onChange={(e) => updateItem(index, 'quantity_dozens', e.target.value)}
                                            className="w-20"
                                          />
                                        </TableCell>
                                        <TableCell>
                                          <Input
                                            type="number"
                                            step="0.01"
                                            value={item.price_per_dozen}
                                            onChange={(e) => updateItem(index, 'price_per_dozen', e.target.value)}
                                            className="w-24"
                                          />
                                        </TableCell>
                                        <TableCell className="font-medium">
                                          Rs. {((parseFloat(item.quantity_dozens) || 0) * (parseFloat(item.price_per_dozen) || 0)).toLocaleString()}
                                        </TableCell>
                                        <TableCell>
                                          <Button type="button" variant="ghost" size="icon" onClick={() => removeItem(index)}>
                                            <Trash2 className="h-4 w-4 text-destructive" />
                                          </Button>
                                        </TableCell>
                                      </TableRow>
                                    ))
                                  )}
                                </TableBody>
                              </Table>
                            </div>
                          </div>

                          {/* Notes and Total */}
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                            <div className="space-y-2">
                              <Label>Notes</Label>
                              <Textarea
                                value={formData.notes}
                                onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                                rows={3}
                              />
                            </div>
                            <div className="space-y-2 text-right">
                              <div className="text-sm text-muted-foreground">Net Amount</div>
                              <div className="text-2xl sm:text-3xl font-bold">Rs. {calculateTotal().toLocaleString()}</div>
                            </div>
                          </div>

                          <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-4">
                            <Button type="button" variant="outline" onClick={handleCloseDialog} className="w-full sm:w-auto">
                              Cancel
                            </Button>
                            <Button type="submit" disabled={saveMutation.isPending || updateMutation.isPending} className="w-full sm:w-auto">
                              {saveMutation.isPending || updateMutation.isPending ? 'Saving...' : 'Save'}
                            </Button>
                          </div>
                        </form>
                      </DialogContent>
                    </Dialog>
                  )}
                </>
              )}
            </div>
          </CardHeader>
          <CardContent>
            {/* Desktop Table View — only one of the two views is rendered */}
            {!isMobile && (
            <div className="border rounded-lg overflow-hidden">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Order #</TableHead>
                    <TableHead>Date</TableHead>
                    <TableHead>Customer</TableHead>
                    <TableHead>Required By</TableHead>
                    <TableHead className="text-right">Amount</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Created By</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {isLoading ? (
                    <TableRow>
                      <TableCell colSpan={8} className="text-center py-8">Loading...</TableCell>
                    </TableRow>
                  ) : filteredOrders?.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={8} className="text-center py-8 text-muted-foreground">
                        No orders found
                      </TableCell>
                    </TableRow>
                  ) : (
                    filteredOrders?.map((order) => {
                      const isExpanded = expandedOrders.has(order.id);
                      const items = getOrderItems(order.id);
                      return (
                        <React.Fragment key={order.id}>
                          <TableRow className="cursor-pointer" onClick={() => toggleExpand(order.id)}>
                            <TableCell className="font-mono">
                              <div className="flex items-center gap-1">
                                {isExpanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                                {order.order_number}
                              </div>
                            </TableCell>
                            <TableCell>{format(new Date(order.order_date), 'dd MMM yyyy')}</TableCell>
                            <TableCell>
                              <div className="flex items-center gap-2">
                                {order.customers?.logo_url && (
                                  <img 
                                    src={order.customers.logo_url} 
                                    alt="" 
                                    className="h-6 w-6 object-contain rounded"
                                  />
                                )}
                                <div>
                                  <div className="font-medium">{order.customers?.name}</div>
                                  <div className="text-xs text-muted-foreground">{order.customers?.code}</div>
                                  {order.customers?.billing_customer && (
                                    <div className="text-xs text-blue-600 font-medium mt-0.5">
                                      Billing: {order.customers.billing_customer}
                                    </div>
                                  )}
                                </div>
                              </div>
                            </TableCell>
                            <TableCell>
                              {order.required_date ? format(new Date(order.required_date), 'dd MMM yyyy') : '-'}
                            </TableCell>
                            <TableCell className="text-right font-medium">
                              Rs. {Number(order.net_amount || 0).toLocaleString()}
                            </TableCell>
                            <TableCell onClick={(e) => e.stopPropagation()}>
                              {canEdit && order.status !== 'delivered' && order.status !== 'cancelled' ? (
                                <Select 
                                  value={order.status} 
                                  onValueChange={(status) => statusMutation.mutate({ id: order.id, status })}
                                >
                                  <SelectTrigger className="w-36">
                                    <Badge className={STATUS_COLORS[order.status]}>
                                      {order.status.replace(/_/g, ' ')}
                                    </Badge>
                                  </SelectTrigger>
                                  <SelectContent>
                                    <SelectItem value="draft">Draft</SelectItem>
                                    <SelectItem value="confirmed">Confirmed</SelectItem>
                                    <SelectItem value="in_production">In Production</SelectItem>
                                    <SelectItem value="ready">Ready</SelectItem>
                                    <SelectItem value="delivered">Delivered</SelectItem>
                                    <SelectItem value="cancelled">Cancelled</SelectItem>
                                  </SelectContent>
                                </Select>
                              ) : (
                                <Badge className={STATUS_COLORS[order.status]}>
                                  {order.status.replace(/_/g, ' ')}
                                </Badge>
                              )}
                              {order.auto_completed_at && (
                                <div className="mt-1 text-xs text-muted-foreground">Auto-completed, balance short-closed (15 days)</div>
                              )}
                              {order.auto_cancelled_at && (
                                <div className="mt-1 text-xs text-muted-foreground">Auto-cancelled (30 days)</div>
                              )}
                              <DispatchProgress lines={getOrderItems(order.id)} status={order.status} className="mt-1" />
                            </TableCell>
                            <TableCell className="text-sm">
                              {order.created_by_user?.full_name || '-'}
                            </TableCell>
                            <TableCell className="text-right" onClick={(e) => e.stopPropagation()}>
                              <div className="flex justify-end gap-1">
                                <OrderMaterialCheckButton
                                  sourceType="sales_order"
                                  sourceId={order.id}
                                  orderNumber={order.order_number}
                                  preview={order.status === 'draft'}
                                  size="icon"
                                />
                                {(order.status === 'confirmed' || order.status === 'in_production') && (
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    title="Create private label job order"
                                    onClick={() => navigate(`/planning/private-label-job-orders?fromSo=${order.id}`)}
                                  >
                                    <Factory className="h-4 w-4" />
                                  </Button>
                                )}
                                {canEditOrder(order) && (
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    title="Edit order"
                                    onClick={() => handleOpenEdit(order)}
                                  >
                                    <Pencil className="h-4 w-4" />
                                  </Button>
                                )}
                                <Button 
                                  variant="ghost" 
                                  size="icon"
                                  onClick={() => setViewOrder(order)}
                                >
                                  <Eye className="h-4 w-4" />
                                </Button>
                                {canDelete && order.status === 'draft' && (
                                  <Button 
                                    variant="ghost" 
                                    size="icon"
                                    onClick={() => {
                                      if (confirm('Delete this order?')) {
                                        deleteMutation.mutate(order.id);
                                      }
                                    }}
                                  >
                                    <Trash2 className="h-4 w-4 text-destructive" />
                                  </Button>
                                )}
                              </div>
                            </TableCell>
                          </TableRow>
                          {isExpanded && (
                            <TableRow>
                              <TableCell colSpan={8} className="bg-muted/30 p-0">
                                <div className="px-8 py-3">
                                  {items.length === 0 ? (
                                    <p className="text-sm text-muted-foreground">No items</p>
                                  ) : (
                                    <Table>
                                      <TableHeader>
                                        <TableRow className="border-b-0">
                                          <TableHead className="h-8 text-xs">Product</TableHead>
                                          <TableHead className="h-8 text-xs text-right">Qty (Dz)</TableHead>
                                          <TableHead className="h-8 text-xs text-right">Price/Dz</TableHead>
                                          <TableHead className="h-8 text-xs text-right">Amount</TableHead>
                                        </TableRow>
                                      </TableHeader>
                                      <TableBody>
                                        {items.map((item: any) => (
                                          <TableRow key={item.id} className="border-b-0">
                                            <TableCell className="py-1 text-sm">{item.products?.code} - {item.products?.name}</TableCell>
                                            <TableCell className="py-1 text-sm text-right">{item.quantity_dozens}</TableCell>
                                            <TableCell className="py-1 text-sm text-right">{Number(item.price_per_dozen || 0).toLocaleString()}</TableCell>
                                            <TableCell className="py-1 text-sm text-right">{Number(item.amount || 0).toLocaleString()}</TableCell>
                                          </TableRow>
                                        ))}
                                        <TableRow className="border-t">
                                          <TableCell className="py-1 text-sm font-semibold text-right">Total:</TableCell>
                                          <TableCell className="py-1 text-sm font-semibold text-right">
                                            {items.reduce((sum: number, item: any) => sum + (item.quantity_dozens || 0), 0)}
                                          </TableCell>
                                          <TableCell className="py-1 text-sm"></TableCell>
                                          <TableCell className="py-1 text-sm font-semibold text-right">
                                            {items.reduce((sum: number, item: any) => sum + (Number(item.amount) || 0), 0).toLocaleString()}
                                          </TableCell>
                                        </TableRow>
                                      </TableBody>
                                    </Table>
                                  )}
                                </div>
                              </TableCell>
                            </TableRow>
                          )}
                        </React.Fragment>
                      );
                    })
                  )}
                </TableBody>
              </Table>
            </div>
            )}

            {/* Mobile Card View */}
            {isMobile && (
            <div className="space-y-3">
              {isLoading ? (
                <div className="text-center py-8 text-muted-foreground">Loading...</div>
              ) : filteredOrders?.length === 0 ? (
                <div className="text-center py-8 text-muted-foreground">No orders found</div>
              ) : (
                filteredOrders?.map((order) => (
                  <div 
                    key={order.id} 
                    className="border rounded-xl p-4 space-y-3 bg-card shadow-sm"
                    onClick={() => setViewOrder(order)}
                  >
                    {/* Header Row */}
                    <div className="flex items-start justify-between">
                      <div>
                        <div className="font-mono font-semibold text-primary">{order.order_number}</div>
                        <div className="text-sm text-muted-foreground">
                          {format(new Date(order.order_date), 'dd MMM yyyy')}
                        </div>
                      </div>
                      <div className="text-right">
                        <Badge className={STATUS_COLORS[order.status]}>{order.status.replace(/_/g, ' ')}</Badge>
                        <DispatchProgress lines={getOrderItems(order.id)} status={order.status} className="mt-1" />
                      </div>
                    </div>

                    {/* Customer */}
                    <div className="flex items-center gap-2">
                      {order.customers?.logo_url && (
                        <img 
                          src={order.customers.logo_url} 
                          alt="" 
                          className="h-8 w-8 object-contain rounded"
                        />
                      )}
                      <div>
                        <div className="font-medium">{order.customers?.name}</div>
                        <div className="text-xs text-muted-foreground">{order.customers?.code}</div>
                        {order.customers?.billing_customer && (
                          <div className="text-xs text-blue-600 font-medium mt-0.5">
                            Billing: {order.customers.billing_customer}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Details Row */}
                    <div className="grid grid-cols-2 gap-2 text-sm">
                      <div>
                        <span className="text-muted-foreground">Required: </span>
                        <span>{order.required_date ? format(new Date(order.required_date), 'dd MMM') : '-'}</span>
                      </div>
                      <div>
                        <span className="text-muted-foreground">By: </span>
                        <span>{order.created_by_user?.full_name || '-'}</span>
                      </div>
                    </div>

                    {/* Footer */}
                    <div className="flex items-center justify-between pt-2 border-t">
                      <div className="text-lg font-bold">
                        Rs. {Number(order.net_amount || 0).toLocaleString()}
                      </div>
                      <div className="flex gap-1" onClick={(e) => e.stopPropagation()}>
                        <OrderMaterialCheckButton
                          sourceType="sales_order"
                          sourceId={order.id}
                          orderNumber={order.order_number}
                          preview={order.status === 'draft'}
                          size="icon"
                        />
                        {canEdit && order.status !== 'delivered' && order.status !== 'cancelled' && (
                          <Select 
                            value={order.status} 
                            onValueChange={(status) => statusMutation.mutate({ id: order.id, status })}
                          >
                            <SelectTrigger className="w-32 h-8 text-xs">
                              <Badge className={STATUS_COLORS[order.status]}>{order.status.replace(/_/g, ' ')}</Badge>
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="draft">Draft</SelectItem>
                              <SelectItem value="confirmed">Confirmed</SelectItem>
                              <SelectItem value="in_production">In Production</SelectItem>
                              <SelectItem value="ready">Ready</SelectItem>
                              <SelectItem value="delivered">Delivered</SelectItem>
                              <SelectItem value="cancelled">Cancelled</SelectItem>
                            </SelectContent>
                          </Select>
                        )}
                        {canEditOrder(order) && (
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8"
                            title="Edit order"
                            onClick={() => handleOpenEdit(order)}
                          >
                            <Pencil className="h-4 w-4" />
                          </Button>
                        )}
                        {canDelete && order.status === 'draft' && (
                          <Button 
                            variant="ghost" 
                            size="icon"
                            className="h-8 w-8"
                            onClick={() => {
                              if (confirm('Delete this order?')) {
                                deleteMutation.mutate(order.id);
                              }
                            }}
                          >
                            <Trash2 className="h-4 w-4 text-destructive" />
                          </Button>
                        )}
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
            )}

            <SalesOrdersListFooter
              shown={orders.length}
              total={totalOrders}
              hasMore={hasMore}
              isFetching={isFetching}
              isSearching={isSearching}
              onLoadMore={loadMore}
            />
          </CardContent>
        </Card>

        {/* View Order Dialog */}
        <Dialog open={!!viewOrder} onOpenChange={() => setViewOrder(null)}>
          <DialogContent className="max-w-3xl">
            <DialogHeader>
              <DialogTitle>Order Details - {viewOrder?.order_number}</DialogTitle>
            </DialogHeader>
            {viewOrder && (
              <>
              <div ref={orderShareRef} className="space-y-4 bg-background p-2">
                <div className="font-semibold text-base">Sales Order - {viewOrder.order_number}</div>
                <div className="grid grid-cols-1 sm:grid-cols-3 max-sm:[&>*]:!col-span-full gap-4">
                  <div>
                    <div className="text-sm text-muted-foreground mb-1.5">Customer</div>
                    <div className="flex items-center gap-3">
                      {viewLogo && (
                        <LogoImage url={viewLogo} alt={`${viewOrder.customers?.name || 'Customer'} logo`} className="h-24 w-24 shrink-0" />
                      )}
                      <div className="font-medium text-base">{viewOrder.customers?.name}</div>
                    </div>
                    {viewOrder.customers?.billing_customer && (
                      <div className="text-xs text-blue-600 font-medium">
                        Billing: {viewOrder.customers.billing_customer}
                      </div>
                    )}
                  </div>
                  <div>
                    <div className="text-sm text-muted-foreground">Order Date</div>
                    <div className="font-medium">{format(new Date(viewOrder.order_date), 'dd MMM yyyy')}</div>
                  </div>
                  <div>
                    <div className="text-sm text-muted-foreground">Required Date</div>
                    <div className="font-medium">
                      {viewOrder.required_date ? format(new Date(viewOrder.required_date), 'dd MMM yyyy') : '-'}
                    </div>
                  </div>
                </div>

                <div className="border rounded-lg overflow-hidden">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Product</TableHead>
                        <TableHead>Grade</TableHead>
                        <TableHead>Packing</TableHead>
                        <TableHead className="text-right">Ordered</TableHead>
                        <TableHead className="text-right">Dispatched</TableHead>
                        <TableHead className="text-right">Pending</TableHead>
                        <TableHead className="text-right">Amount</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {orderItems?.map((item: any) => (
                        <TableRow key={item.id}>
                          <TableCell>{item.products?.code || '-'}{item.products?.name ? ` - ${item.products.name}` : ''}</TableCell>
                          <TableCell>{item.grades?.code || '-'}</TableCell>
                          <TableCell>{item.packing_type || '-'}</TableCell>
                          <TableCell className="text-right">{item.quantity_dozens} Dz</TableCell>
                          <TableCell className="text-right">{item.quantity_dispatched || 0} Dz</TableCell>
                          <TableCell className="text-right font-medium">
                            {item.quantity_dozens - (item.quantity_dispatched || 0)} Dz
                          </TableCell>
                          <TableCell className="text-right">Rs. {Number(item.amount || 0).toLocaleString()}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>

                <div className="flex justify-between items-center pt-4 border-t">
                  <div>
                    <Badge className={STATUS_COLORS[viewOrder.status]}>
                      {viewOrder.status.replace(/_/g, ' ')}
                    </Badge>
                  </div>
                  <div className="text-right">
                    <div className="text-sm text-muted-foreground">Net Amount</div>
                    <div className="text-2xl font-bold">Rs. {Number(viewOrder.net_amount || 0).toLocaleString()}</div>
                  </div>
                </div>
              </div>
              <Button onClick={handleShareWhatsApp} disabled={sharing} className="w-full bg-[#25D366] hover:bg-[#1ebe5b] text-white">
                <Share2 className="h-4 w-4 mr-2" /> {sharing ? 'Preparing image...' : 'Share on WhatsApp'}
              </Button>
              </>
            )}
          </DialogContent>
        </Dialog>

        {/* Product Management Dialog */}
        <Dialog open={isAddProductOpen} onOpenChange={(open) => {
          setIsAddProductOpen(open);
          if (!open) {
            setEditingProduct(null);
            setNewProduct({ code: '', name: '', description: '' });
          }
        }}>
          <DialogContent className="max-w-2xl max-h-[80vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>Manage Products</DialogTitle>
            </DialogHeader>
            <div className="space-y-6">
              {/* Add New Product Form */}
              <div className="space-y-4 p-4 border rounded-lg bg-muted/30">
                <h4 className="font-medium">{editingProduct ? 'Edit Product' : 'Add New Product'}</h4>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <AutoCodeField
                    entity="products"
                    value={editingProduct?.code}
                    isEdit={!!editingProduct}
                    label="Product Code"
                  />
                  <div className="space-y-2">
                    <Label>Product Name *</Label>
                    <Input
                      value={editingProduct ? editingProduct.name : newProduct.name}
                      onChange={(e) => editingProduct 
                        ? setEditingProduct({ ...editingProduct, name: e.target.value })
                        : setNewProduct({ ...newProduct, name: e.target.value })
                      }
                      placeholder="Enter product name"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>Description</Label>
                    <Input
                      value={editingProduct ? editingProduct.description : newProduct.description}
                      onChange={(e) => editingProduct 
                        ? setEditingProduct({ ...editingProduct, description: e.target.value })
                        : setNewProduct({ ...newProduct, description: e.target.value })
                      }
                      placeholder="Optional"
                    />
                  </div>
                </div>
                <div className="flex justify-end gap-2">
                  {editingProduct && (
                    <Button type="button" variant="outline" onClick={() => {
                      setEditingProduct(null);
                      setNewProduct({ code: '', name: '', description: '' });
                    }}>
                      Cancel Edit
                    </Button>
                  )}
                  <Button
                    type="button"
                    onClick={() => {
                      if (editingProduct) {
                        if (!editingProduct.name) {
                          toast.error('Name is required');
                          return;
                        }
                        editProductMutation.mutate(editingProduct);
                      } else {
                        if (!newProduct.name) {
                          toast.error('Name is required');
                          return;
                        }
                        addProductMutation.mutate(newProduct);
                      }
                    }}
                    disabled={addProductMutation.isPending || editProductMutation.isPending}
                  >
                    {editingProduct 
                      ? (editProductMutation.isPending ? 'Updating...' : 'Update Product')
                      : (addProductMutation.isPending ? 'Adding...' : 'Add Product')
                    }
                  </Button>
                </div>
              </div>

              {/* Products List */}
              <div className="space-y-2">
                <h4 className="font-medium">Existing Products</h4>
                <div className="border rounded-lg overflow-hidden max-h-64 overflow-y-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Code</TableHead>
                        <TableHead>Name</TableHead>
                        <TableHead className="text-right">Actions</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {products?.length === 0 ? (
                        <TableRow>
                          <TableCell colSpan={3} className="text-center py-4 text-muted-foreground">
                            No products found
                          </TableCell>
                        </TableRow>
                      ) : (
                        products?.map((product) => (
                          <TableRow key={product.id}>
                            <TableCell className="font-mono">{product.code}</TableCell>
                            <TableCell>{product.name}</TableCell>
                            <TableCell className="text-right">
                              <div className="flex justify-end gap-1">
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon"
                                  className="h-8 w-8"
                                  onClick={() => setEditingProduct({
                                    id: product.id,
                                    code: product.code,
                                    name: product.name,
                                    description: '',
                                  })}
                                >
                                  <Pencil className="h-4 w-4" />
                                </Button>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon"
                                  className="h-8 w-8"
                                  onClick={() => {
                                    if (confirm('Are you sure you want to delete this product?')) {
                                      deleteProductMutation.mutate(product.id);
                                    }
                                  }}
                                  disabled={deleteProductMutation.isPending}
                                >
                                  <Trash2 className="h-4 w-4 text-destructive" />
                                </Button>
                              </div>
                            </TableCell>
                          </TableRow>
                        ))
                      )}
                    </TableBody>
                  </Table>
                </div>
              </div>

              <div className="flex justify-end">
                <Button type="button" variant="outline" onClick={() => setIsAddProductOpen(false)}>
                  Close
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>
      </div>
    </ERPLayout>
  );
}
