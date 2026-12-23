import type { Candidate, ParseInput, ParseProvider, ProviderResult } from '../types'

function extractTime(text: string): string | null {
  const hhmm = text.match(/\b(\d{1,2}):(\d{2})\b/)
  if (hhmm) {
    const h = Number(hhmm[1])
    const m = Number(hhmm[2])
    if (h >= 0 && h <= 23 && m >= 0 && m <= 59) {
      return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
    }
  }
  const ko = text.match(/(오전|오후)?\s*(\d{1,2})시(?:\s*(\d{1,2})분)?/)
  if (ko) {
    let h = Number(ko[2])
    const m = ko[3] ? Number(ko[3]) : 0
    if (ko[1] === '오후' && h < 12) h += 12
    if (ko[1] === '오전' && h === 12) h = 0
    if (h >= 0 && h <= 23 && m >= 0 && m <= 59) {
      return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
    }
  }
  return null
}

function extractAmount(text: string): { amount: number; currency: string } | null {
  const won = text.match(/(\d[\d,]*)\s*원/)
  if (won) {
    const amount = Number(won[1]!.replace(/,/g, ''))
    if (Number.isFinite(amount) && amount > 0) return { amount, currency: 'KRW' }
  }
  return null
}

export class MockParseProvider implements ParseProvider {
  readonly name = 'mock'
  readonly supports = { text: true, image: true }

  async run(input: ParseInput): Promise<ProviderResult> {
    if (input.type === 'image') {
      const candidate: Candidate = {
        kind: 'booking',
        title: '이미지 예약 후보',
        date: input.today,
        startTime: null,
        confirmationNo: null,
        amount: null,
        currency: null,
        memo: `이미지(${input.mimeType})에서 추출된 모의 후보`,
      }
      return { raw: { candidates: [candidate] } }
    }

    const trimmed = input.text.trim()
    const title = (trimmed.split(/\r?\n/)[0] || '메모').slice(0, 60) || '메모'
    const startTime = extractTime(trimmed)
    const money = extractAmount(trimmed)

    if (money && !/예약|항공|호텔|숙소/.test(trimmed)) {
      const candidate: Candidate = {
        kind: 'expense',
        title,
        amount: money.amount,
        currency: money.currency,
        date: input.today,
      }
      return { raw: { candidates: [candidate] } }
    }

    if (/예약|항공|호텔|숙소/.test(trimmed)) {
      const candidate: Candidate = {
        kind: 'booking',
        title,
        date: input.today,
        startTime,
        confirmationNo: null,
        amount: money?.amount ?? null,
        currency: money?.currency ?? null,
        memo: null,
      }
      return { raw: { candidates: [candidate] } }
    }

    const candidate: Candidate = {
      kind: 'itinerary',
      title,
      date: input.today,
      startTime,
      placeName: null,
      memo: null,
    }
    return { raw: { candidates: [candidate] } }
  }
}
