import type { TranscribeInput, TranscribeProvider, TranscribeProviderResult } from '../types'

export class MockTranscribeProvider implements TranscribeProvider {
  readonly name = 'mock'

  async run(_input: TranscribeInput): Promise<TranscribeProviderResult> {
    return { raw: { text: '내일 오전 10시 속초 중앙시장 점심' } }
  }
}
