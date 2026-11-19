import { ref } from 'vue';

/** A button's command: busy while it runs, its refusal kept to show. */
export function useAction() {
  const busy = ref(false);
  const error = ref<string>();
  async function run<T>(command: () => Promise<T>): Promise<T | undefined> {
    busy.value = true;
    error.value = undefined;
    try {
      return await command();
    } catch (failure) {
      error.value = (failure as Error).message;
      return undefined;
    } finally {
      busy.value = false;
    }
  }
  return { busy, error, run };
}
