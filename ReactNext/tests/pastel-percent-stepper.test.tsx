import { describe, expect, it, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { PastelPercentStepper } from '@/components/ui/pastel-percent-stepper'

describe('PastelPercentStepper (Edit.png Reference Design)', () => {
  it('renders initial formatted percentage value and percent glyphs', () => {
    const handleChange = vi.fn()
    render(<PastelPercentStepper value={50} onChange={handleChange} />)

    const input = screen.getByRole('textbox', { name: /percentage share/i }) as HTMLInputElement
    expect(input.value).toBe('50.0')

    // Expect the % indicators (squircle badge + suffix)
    expect(screen.getByText('%')).toBeInTheDocument()
  })

  it('increments by step when clicking ChevronUp', async () => {
    const handleChange = vi.fn()
    render(<PastelPercentStepper value={50} step={1} onChange={handleChange} />)

    const upButton = screen.getByRole('button', { name: /increase percentage/i })
    fireEvent.click(upButton)

    expect(handleChange).toHaveBeenCalledWith(51)
  })

  it('decrements by step when clicking ChevronDown', async () => {
    const handleChange = vi.fn()
    render(<PastelPercentStepper value={50} step={1} onChange={handleChange} />)

    const downButton = screen.getByRole('button', { name: /decrease percentage/i })
    fireEvent.click(downButton)

    expect(handleChange).toHaveBeenCalledWith(49)
  })

  it('clamps at minimum (0) and maximum (100)', () => {
    const handleChange = vi.fn()
    const { rerender } = render(
      <PastelPercentStepper value={100} max={100} onChange={handleChange} />
    )

    const upButton = screen.getByRole('button', { name: /increase percentage/i })
    expect(upButton).toBeDisabled()

    rerender(<PastelPercentStepper value={0} min={0} onChange={handleChange} />)
    const downButton = screen.getByRole('button', { name: /decrease percentage/i })
    expect(downButton).toBeDisabled()
  })

  it('supports direct text editing and clamps on change', async () => {
    const user = userEvent.setup()
    const handleChange = vi.fn()
    render(<PastelPercentStepper value={25} onChange={handleChange} />)

    const input = screen.getByRole('textbox', { name: /percentage share/i })
    await user.clear(input)
    await user.type(input, '75.5')

    expect(handleChange).toHaveBeenLastCalledWith(75.5)
  })

  it('supports keyboard ArrowUp and ArrowDown keys', () => {
    const handleChange = vi.fn()
    render(<PastelPercentStepper value={50} onChange={handleChange} />)

    const input = screen.getByRole('textbox', { name: /percentage share/i })
    fireEvent.keyDown(input, { key: 'ArrowUp' })
    expect(handleChange).toHaveBeenCalledWith(51)

    fireEvent.keyDown(input, { key: 'ArrowDown' })
    expect(handleChange).toHaveBeenLastCalledWith(50)
  })

  it('renders pastel-violet variant by default (matching reference Edit.png)', () => {
    const { container } = render(<PastelPercentStepper value={50} onChange={() => {}} />)
    expect(container.firstChild).toHaveClass('border-[#C7D2FE]/90')
    expect(container.firstChild).toHaveClass('bg-white')
  })

  it('supports dark-emerald variant when specified', () => {
    const { container } = render(
      <PastelPercentStepper value={50} variant="dark-emerald" onChange={() => {}} />
    )
    expect(container.firstChild).toHaveClass('border-[#00E599]')
    expect(container.firstChild).toHaveClass('bg-[#0C1515]')
  })
})
