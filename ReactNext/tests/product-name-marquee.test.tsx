import { describe, expect, it, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { ProductNameInput, ProductNameDisplay } from '@/components/forms/product-form'
import { BillStoreProvider } from '@/lib/store'
import type { ProductItem } from '@/types/split'

describe('ProductNameInput and ProductNameDisplay hover/focus overlay', () => {
  beforeEach(() => {
    window.localStorage.clear()
  })

  it('shows no moving animation when idle and reveals full name on top when hovered or focused', () => {
    const clientWidthSpy = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(100)
    const scrollWidthSpy = vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(210)

    const item: ProductItem = {
      id: 'item-1',
      name: 'Chicken Biriyani',
      quantity: 3,
      unitPrice: 18000,
      allocation: { mode: 'equal', participantIds: ['p1'] },
    }

    const { container } = render(
      <BillStoreProvider>
        <ProductNameInput item={item} />
      </BillStoreProvider>
    )

    // No moving animation when idle
    expect(container.querySelector('.animate-product-marquee')).not.toBeInTheDocument()
    expect(screen.queryByText('Chicken Biriyani')).not.toBeInTheDocument()

    // Hovering reveals the full name overlay on top
    const wrapper = container.querySelector('.relative.min-w-0.w-full')!
    fireEvent.mouseEnter(wrapper)
    expect(screen.getByText('Chicken Biriyani')).toBeInTheDocument()

    // Leaving hides the overlay again
    fireEvent.mouseLeave(wrapper)
    expect(screen.queryByText('Chicken Biriyani')).not.toBeInTheDocument()

    // Focusing expands input width to fit full text
    const input = screen.getByLabelText('Product name')
    fireEvent.focus(input)
    expect((input as HTMLInputElement).style.width).toContain('230px')

    clientWidthSpy.mockRestore()
    scrollWidthSpy.mockRestore()
  })

  it('shows hover overlay on read-only ProductNameDisplay only when overflowing', () => {
    const clientWidthSpy = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(100)
    const scrollWidthSpy = vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(210)

    const { container } = render(<ProductNameDisplay name="Chicken Biriyani" />)
    expect(container.querySelector('.animate-product-marquee')).not.toBeInTheDocument()
    expect(screen.getAllByText('Chicken Biriyani')).toHaveLength(1)

    const wrapper = container.querySelector('.relative.min-w-0.w-full')!
    fireEvent.mouseEnter(wrapper)
    expect(screen.getAllByText('Chicken Biriyani')).toHaveLength(2)

    clientWidthSpy.mockRestore()
    scrollWidthSpy.mockRestore()
  })
})
