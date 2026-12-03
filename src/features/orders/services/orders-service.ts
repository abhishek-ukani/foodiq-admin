import { supabase } from '@/lib/supabase'
import { getDefaultBranchId } from '@/lib/default-branch'
import { incrementMenuItemSoldQty, decrementOrderItemsSoldQty } from '@/features/menu/services/daily-menu-service'
import type { ItemKind, MealType, OrderStatus, PaymentMethod, PaymentStatus, Tables, TablesInsert, TablesUpdate } from '@/types/database.types'

export type AdminOrder = Tables<'orders'> & {
  order_items: Tables<'order_items'>[]
  customer_profile?: Tables<'profiles'> | null
}

export type AdminOrderItemInput = {
  food_item_id: string
  variant_id?: string | null
  product_code?: string | null
  variant_code?: string | null
  variant_sku?: string | null
  variant_snapshot?: any
  item_name: string
  item_kind: ItemKind
  item_image_url?: string | null
  unit_price: number
  quantity: number
  customizations?: any[]
  customization_total?: number
  line_total: number
  special_instructions?: string | null
}

export type CreateAdminOrderInput = {
  userId: string
  contactName?: string | null
  contactPhone?: string | null
  addressId?: string | null
  addressLine1?: string | null
  addressLine2?: string | null
  landmark?: string | null
  city?: string | null
  state?: string | null
  pincode?: string | null
  saveNewAddress?: boolean
  addressLabel?: 'home' | 'work' | 'other'
  deliveryDate: string
  deliverySlotId?: string | null
  deliverySlotLabel?: string | null
  paymentMethod?: PaymentMethod | null
  paymentStatus?: PaymentStatus | null
  paymentReference?: string | null
  orderStatus: OrderStatus
  subtotal: number
  deliveryCharge: number
  discountAmount: number
  taxAmount: number
  totalAmount: number
  specialInstructions?: string | null
  items: AdminOrderItemInput[]
}

export type FoodItemForOrder = Tables<'food_items'> & {
  categories: Pick<Tables<'categories'>, 'id' | 'name'> | null
  item_customizations?: Tables<'item_customizations'>[]
  food_item_variants: Tables<'food_item_variants'>[]
  thali_option_groups: (Tables<'thali_option_groups'> & {
    thali_option_items: Tables<'thali_option_items'>[]
  })[]
}

export async function fetchOrders(): Promise<AdminOrder[]> {
  const { data, error } = await supabase
    .from('orders')
    .select('*, order_items(*), customer_profile:profiles!orders_user_id_fkey(*)')
    .order('placed_at', { ascending: false })
  if (error) throw error
  return data as unknown as AdminOrder[]
}

export async function updateOrderStatus(
  id: string,
  status: OrderStatus,
  reason?: string,
): Promise<void> {
  const patch: TablesUpdate<'orders'> = { status }
  if (status === 'rejected') patch.rejection_reason = reason ?? null
  if (status === 'cancelled') patch.cancellation_reason = reason ?? null

  const { error } = await supabase.from('orders').update(patch).eq('id', id)
  if (error) throw error

  // Release inventory when order is cancelled or rejected
  if (status === 'cancelled' || status === 'rejected') {
    await decrementOrderItemsSoldQty(id).catch(() => {/* non-critical */})
  }
}

export async function updateOrderDeliveryCharge(
  id: string,
  newDeliveryCharge: number,
): Promise<void> {
  const { data: order, error: fetchErr } = await supabase
    .from('orders')
    .select('subtotal, tax_amount, discount_amount')
    .eq('id', id)
    .single()

  if (fetchErr || !order) throw new Error(fetchErr?.message || 'Order not found')

  const newTotal = Number(order.subtotal || 0) + Number(newDeliveryCharge) + Number(order.tax_amount || 0) - Number(order.discount_amount || 0)

  const { error } = await supabase
    .from('orders')
    .update({
      delivery_charge: newDeliveryCharge,
      total_amount: newTotal,
      is_out_of_zone: false,
    })
    .eq('id', id)

  if (error) throw error
}

export async function fetchActiveDeliverySlots(): Promise<Tables<'delivery_slots'>[]> {
  const { data, error } = await supabase
    .from('delivery_slots')
    .select('*')
    .eq('is_active', true)
    .order('display_order', { ascending: true })
  if (error) throw error
  return data
}

export async function fetchFoodItemsForOrder(): Promise<FoodItemForOrder[]> {
  const { data, error } = await supabase
    .from('food_items')
    .select('*, categories(id, name), food_item_variants(*), thali_option_groups(*, thali_option_items(*))')
    .eq('is_available', true)
    .order('name', { ascending: true })
  if (error) throw error
  return data as unknown as FoodItemForOrder[]
}

export type ResolvedAdminOptionItem = {
  id: string
  label: string
  price_delta: number
  is_default: boolean
  is_available: boolean
  linked_food_item_id?: string | null
}

export type ResolvedAdminOptionGroup = {
  id: string
  name: string
  is_required: boolean
  min_select: number
  max_select: number
  options: ResolvedAdminOptionItem[]
}

/**
 * Dynamically resolves Thali option groups for the admin "Place Order" dialog.
 * Merges statically-configured thali_option_items with today's daily_menu_items
 * so the admin sees the same Sabji / Bread / Sweet choices as customers on the web.
 */
export async function fetchThaliOptionGroupsForAdminOrder(
  foodItemId: string,
  deliveryDate: string,
  selectedMealType?: string,
): Promise<ResolvedAdminOptionGroup[]> {
  // 1. Fetch the structural option groups (with their manually-set static items)
  const { data: groups, error: groupErr } = await supabase
    .from('thali_option_groups')
    .select('*, thali_option_items(*, food_items:linked_food_item_id(id, name, is_available))')
    .eq('food_item_id', foodItemId)
    .eq('is_active', true)
    .order('display_order')

  if (groupErr || !groups || groups.length === 0) return []

  // 2. Resolve the active meal type for the delivery date
  let mealType = selectedMealType || 'lunch'
  if (!selectedMealType) {
    const { data: publishedMenus } = await supabase
      .from('daily_menus')
      .select('meal_type, cutoff_time')
      .eq('menu_date', deliveryDate)
      .eq('is_published', true)

    if (publishedMenus && publishedMenus.length > 0) {
      const nowStr = new Date().toTimeString().substring(0, 5)
      const openMenu = publishedMenus.find((m) => {
        const cutoff = m.cutoff_time || (m.meal_type === 'lunch' ? '10:00:00' : '18:00:00')
        return nowStr < cutoff.substring(0, 5)
      })
      mealType = openMenu ? openMenu.meal_type : publishedMenus[0].meal_type
    }
  }

  // 3. Fetch daily menu items for the target date/meal (same logic as web's thali-customizer-service)
  const { data: dailyItems } = await supabase
    .from('daily_menu_items')
    .select('*, food_items(*, categories(id, name, category_type)), daily_menus!inner(menu_date, is_published, meal_type)')
    .eq('daily_menus.menu_date', deliveryDate)
    .eq('daily_menus.meal_type', mealType as MealType)
    .eq('daily_menus.is_published', true)
    .eq('is_available', true)
    .neq('is_thali_option', false)

  const resolvedGroups: ResolvedAdminOptionGroup[] = []

  for (const grp of (groups as any[])) {
    const rawItems = ((grp.thali_option_items as any[]) || []).filter((i: any) => i.is_active !== false)

    // Static items manually configured for this group
    const manualOptions: ResolvedAdminOptionItem[] = rawItems.map((item: any) => ({
      id: item.id,
      label: item.food_items?.name || item.label,
      price_delta: Number(item.price_delta || 0),
      is_default: item.is_default,
      is_available: item.food_items?.is_available ?? true,
      linked_food_item_id: item.linked_food_item_id,
    }))

    // Dynamic daily-menu items matched to this group by category name / type
    const groupNameLower = (grp.name as string).toLowerCase()
    const targetCategoryId = grp.target_category_id

    const matchedDailyItems: any[] = (dailyItems || []).filter((di: any) => {
      if (targetCategoryId && di.food_items?.category_id === targetCategoryId) return true
      const catName = di.food_items?.categories?.name?.toLowerCase() || ''
      const itemName = di.food_items?.name?.toLowerCase() || ''
      const catType = di.food_items?.categories?.category_type || ''

      if (groupNameLower.includes('sabji') || groupNameLower.includes('sabzi') || groupNameLower.includes('curry') || groupNameLower.includes('subji')) {
        return catType === 'sabji' || catName.includes('sabji') || catName.includes('sabzi') || catName.includes('shaak') || catName.includes('bhaji') || itemName.includes('paneer') || itemName.includes('aloo') || itemName.includes('curry')
      }
      if (groupNameLower.includes('roti') || groupNameLower.includes('bread') || groupNameLower.includes('bhakhri') || groupNameLower.includes('bhakhari') || groupNameLower.includes('rotla') || groupNameLower.includes('puri')) {
        return catType === 'bread' || catName.includes('bread') || catName.includes('roti') || catName.includes('bhakhri') || catName.includes('bhakhari') || catName.includes('rotla') || catName.includes('puri') || itemName.includes('roti') || itemName.includes('rotli') || itemName.includes('bhakhri') || itemName.includes('bhakhari') || itemName.includes('paratha')
      }
      if (groupNameLower.includes('sweet') || groupNameLower.includes('mithai') || groupNameLower.includes('dessert')) {
        return catType === 'sweet' || catName.includes('sweet') || catName.includes('dessert') || catName.includes('mithai') || itemName.includes('halwa') || itemName.includes('shrikhand')
      }
      if (groupNameLower.includes('snack') || groupNameLower.includes('farsan')) {
        return catType === 'snack' || catName.includes('snack') || catName.includes('farsan') || itemName.includes('dhokla') || itemName.includes('samosa')
      }
      if (groupNameLower.includes('accompaniment') || groupNameLower.includes('side')) {
        return catType === 'accompaniment' || catName.includes('accompaniment') || catName.includes('sambhar') || catName.includes('salad') || catName.includes('pickle') || catName.includes('achar')
      }
      return false
    })

    const dailyOptions: ResolvedAdminOptionItem[] = matchedDailyItems.map((dItem: any) => ({
      id: dItem.id,
      label: dItem.food_items?.name || 'Daily Special',
      price_delta: dItem.price_override ? dItem.price_override - (dItem.food_items?.price || 0) : 0,
      is_default: false,
      is_available: dItem.is_available,
      linked_food_item_id: dItem.food_item_id,
    }))

    // Merge: avoid duplicates between daily and manual items
    const dailyFoodIds = new Set(dailyOptions.map((o) => o.linked_food_item_id).filter(Boolean))
    const uniqueManualOptions = manualOptions.filter(
      (mo) => !mo.linked_food_item_id || !dailyFoodIds.has(mo.linked_food_item_id),
    )

    const allOptions = [...dailyOptions, ...uniqueManualOptions].sort(
      (a, b) => (b.is_default ? 1 : 0) - (a.is_default ? 1 : 0),
    )

    resolvedGroups.push({
      id: grp.id,
      name: grp.name,
      is_required: grp.is_required ?? false,
      min_select: grp.min_select ?? (grp.is_required ? 1 : 0),
      max_select: grp.max_select ?? 1,
      options: allOptions,
    })
  }

  return resolvedGroups
}

export async function createAdminOrder(input: CreateAdminOrderInput): Promise<Tables<'orders'>> {
  const branch_id = await getDefaultBranchId()

  let finalAddressId = input.addressId ?? null

  // If user requested to save new address (only if address fields are provided)
  if (input.saveNewAddress && !input.addressId && input.addressLine1 && input.city) {
    const { data: newAddr, error: addrError } = await supabase
      .from('addresses')
      .insert({
        user_id: input.userId,
        contact_name: input.contactName ?? '',
        contact_phone: input.contactPhone ?? '',
        address_line1: input.addressLine1,
        address_line2: input.addressLine2 ?? null,
        landmark: input.landmark ?? null,
        city: input.city,
        state: input.state ?? '',
        pincode: input.pincode ?? '',
        label: input.addressLabel ?? 'home',
        is_default: false,
        meal_type_tag: 'both',
      })
      .select()
      .single()

    if (!addrError && newAddr) {
      finalAddressId = newAddr.id
    }
  }

  // Generate Option 1 decodable order ID: FIQ-[CAT]-[SLOT][YYMMDD]-[RAND]
  const kinds = new Set(
    input.items.map((i) => {
      const k = (i.item_kind || '').toLowerCase()
      const n = (i.item_name || '').toLowerCase()
      if (k === 'thali' || n.includes('thali')) return 'thali'
      if (k === 'tiffin' || n.includes('tiffin')) return 'tiffin'
      return 'alacarte'
    }),
  )

  let catCode = 'ALA'
  if (kinds.has('thali') && kinds.has('alacarte')) {
    catCode = 'MIX'
  } else if (kinds.has('thali')) {
    catCode = 'THL'
  } else if (kinds.has('tiffin')) {
    catCode = 'TIF'
  }

  const slotLabel = (input.deliverySlotLabel || '').toLowerCase()
  let slotCode = 'L'
  if (slotLabel.includes('dinner') || slotLabel.includes('evening') || slotLabel.includes('pm')) {
    slotCode = 'D'
  } else if (slotLabel.includes('lunch') || slotLabel.includes('morning') || slotLabel.includes('am')) {
    slotCode = 'L'
  } else {
    slotCode = new Date().getHours() >= 16 ? 'D' : 'L'
  }

  let dateCode = ''
  if (input.deliveryDate && input.deliveryDate.length >= 10) {
    const raw = input.deliveryDate.substring(0, 10).replace(/-/g, '')
    dateCode = raw.length === 8 ? raw.substring(2) : raw
  } else {
    const d = new Date()
    const yy = d.getFullYear().toString().slice(-2)
    const mm = (d.getMonth() + 1).toString().padStart(2, '0')
    const dd = d.getDate().toString().padStart(2, '0')
    dateCode = `${yy}${mm}${dd}`
  }

  const timeSuffix = Date.now().toString().slice(-4)
  const randNum = Math.floor(1000 + Math.random() * 9000).toString().slice(-2)
  const orderNumber = `FIQ-${catCode}-${slotCode}${dateCode}-${timeSuffix}${randNum}`

  const orderInsert: TablesInsert<'orders'> = {
    order_number: orderNumber,
    branch_id,
    user_id: input.userId,
    status: input.orderStatus,
    payment_method: input.paymentMethod ?? null,
    payment_status: input.paymentStatus ?? null,
    payment_reference: input.paymentReference ?? null,
    delivery_date: input.deliveryDate,
    delivery_slot_id: input.deliverySlotId ?? null,
    delivery_slot_label: input.deliverySlotLabel ?? null,
    address_id: finalAddressId,
    contact_name: input.contactName ?? null,
    contact_phone: input.contactPhone ?? null,
    address_line1: input.addressLine1 ?? null,
    address_line2: input.addressLine2 ?? null,
    landmark: input.landmark ?? null,
    city: input.city ?? null,
    state: input.state ?? null,
    pincode: input.pincode ?? null,
    subtotal: input.subtotal,
    delivery_charge: input.deliveryCharge,
    discount_amount: input.discountAmount,
    tax_amount: input.taxAmount,
    total_amount: input.totalAmount,
    special_instructions: input.specialInstructions ?? null,
    meal_type: (input.deliverySlotLabel || '').toLowerCase().includes('dinner') ? 'dinner' : 'lunch',
    is_out_of_zone: false,
    placed_at: new Date().toISOString(),
  }

  let currentOrderInsert: Record<string, any> = { ...orderInsert }
  let createdOrder: Tables<'orders'> | null = null
  let orderErr: any = null

  for (let attempt = 0; attempt < 5; attempt++) {
    const res = await supabase
      .from('orders')
      .insert(currentOrderInsert as any)
      .select()
      .single()

    if (!res.error && res.data) {
      createdOrder = res.data
      orderErr = null
      break
    }

    orderErr = res.error
    const match = res.error?.message?.match(/Could not find the '([^']+)' column of 'orders' in the schema cache/)
    if (match && match[1]) {
      const missingColumn = match[1]
      const { [missingColumn]: _removed, ...rest } = currentOrderInsert
      currentOrderInsert = rest
      continue
    }

    break
  }

  if (orderErr || !createdOrder) {
    throw new Error(orderErr?.message || 'Failed to insert order record')
  }

  // Insert order items
  // Note: product_code, variant_code, and variant_sku are not present in the remote order_items schema.
  // We only include guaranteed columns and use dynamic retry fallback for any unmigrated columns.
  const baseItems: Record<string, any>[] = input.items.map((item) => {
    const row: Record<string, any> = {
      order_id: createdOrder.id,
      food_item_id: item.food_item_id,
      variant_id: item.variant_id ?? null,
      item_name: item.item_name,
      item_kind: item.item_kind,
      item_image_url: item.item_image_url ?? null,
      unit_price: item.unit_price,
      quantity: item.quantity,
      customizations: item.customizations || [],
      customization_total: item.customization_total || 0,
      line_total: item.line_total,
      special_instructions: item.special_instructions ?? null,
    }
    if (item.variant_snapshot) {
      row.variant_snapshot = item.variant_snapshot
    }
    return row
  })

  let currentItems = baseItems
  let insertSuccess = false
  let lastError: any = null

  for (let attempt = 0; attempt < 5; attempt++) {
    const { error: itemsErr } = await supabase.from('order_items').insert(currentItems as any)
    if (!itemsErr) {
      insertSuccess = true
      break
    }

    lastError = itemsErr
    // If error is PGRST204 (column not found in schema cache), strip the offending column and retry
    const match = itemsErr.message?.match(/Could not find the '([^']+)' column of 'order_items' in the schema cache/)
    if (match && match[1]) {
      const missingColumn = match[1]
      currentItems = currentItems.map((item) => {
        const { [missingColumn]: _removed, ...rest } = item
        return rest
      })
      continue
    }

    break
  }

  if (!insertSuccess) {
    // Clean up created order to avoid orphaned order
    try {
      await supabase.from('orders').delete().eq('id', createdOrder.id)
    } catch (cleanupErr) {
      console.warn('Failed to clean up orphaned order after item insert failure:', cleanupErr)
    }
    throw new Error(`Order created but failed to save items: ${lastError?.message || 'Unknown error'}`)
  }

  // Insert audit status history
  await supabase.from('order_status_history').insert({
    order_id: createdOrder.id,
    from_status: null,
    to_status: input.orderStatus,
    note: 'Order placed by Admin on behalf of customer',
  })

  // Increment sold_quantity for each item in the matching daily_menu_items row
  await Promise.allSettled(
    input.items.map((item) =>
      incrementMenuItemSoldQty(item.food_item_id, input.deliveryDate, item.quantity),
    ),
  )

  // Background sync customer's total_orders and total_spent in profiles table
  if (input.userId) {
    (async () => {
      try {
        const { data: userOrders } = await supabase
          .from('orders')
          .select('total_amount, status')
          .eq('user_id', input.userId)
        if (userOrders) {
          const valid = userOrders.filter((o) => o.status !== 'cancelled' && o.status !== 'rejected')
          await supabase
            .from('profiles')
            .update({
              total_orders: valid.length,
              total_spent: valid.reduce((sum, o) => sum + Number(o.total_amount || 0), 0),
            })
            .eq('id', input.userId)
        }
      } catch {
        // Non-critical background sync
      }
    })()
  }

  return createdOrder
}

