/** Film and pictures of the post: a webhook that sends every purchase on to the mailing list. */
import { publicReceiver } from '../scripts/tutorial/tunnel.mjs';

let receiver;
const label = (m, key) => new RegExp(`^${m(key).split(' {')[0]} `);
const dialog = (r) => r.page.getByRole('dialog');

export default {
  data: {
    pl: { url: 'https://n8n.example.com/webhook/zakup' },
    en: { url: 'https://n8n.example.com/webhook/purchase' },
  },

  async seed() {
    receiver ??= await publicReceiver();
  },
  close: () => receiver?.close(),

  steps: [
    {
      say: {
        pl: 'Jak sprawić, żeby kupujący e-booka sam trafiał na listę mailingową? Ola otwiera Webhooki i klika Dodaj Endpoint.',
        en: 'How do you get every e-book buyer onto your email list? Ola opens Webhooks and clicks Add Endpoint.',
      },
      async run(r, { locale, data, m }) {
        // The reader's address stays on screen; the panel saves and calls the temporary public one behind it.
        await r.page.route('**/api/v1/webhooks**', async (route) => {
          const body = route.request().postData();
          const response = await route.fetch(body ? { postData: body.replaceAll(data.url, receiver.url) } : {});
          await route.fulfill({ response, body: (await response.text()).replaceAll(receiver.url, data.url) });
        });
        const add = r.page.getByRole('button', { name: m('admin.webhooks.addEndpoint') }).first();
        await r.go(`/${locale}/dashboard/webhooks`, add);
        await r.click(add, { wide: true });
      },
    },
    {
      say: {
        pl: 'Wkleja adres z n8n i zaznacza zdarzenie Zakup zakończony.',
        en: 'She pastes the address from n8n and selects the Purchase Completed event.',
      },
      shot: {
        name: 'krok-1-endpoint',
        alt: { pl: 'Nowy webhook: adres z n8n i zaznaczone zdarzenie Zakup zakończony', en: 'New webhook: the n8n address and the Purchase Completed event selected' },
      },
      async run(r, { data, m }) {
        const url = r.page.locator('#webhook-url');
        await r.type(url, data.url);
        const event = r.page.locator('#webhook-events label').filter({ hasText: 'purchase.completed' });
        await r.click(event, { act: () => event.locator('input').check() });
        await r.shot(this.shot.name, [url.locator('xpath=..'), event], 14, 440);
      },
    },
    {
      say: {
        pl: 'Po kliknięciu Utwórz kopiuje sekret podpisu, bo Sellf pokazuje go w całości tylko raz.',
        en: 'After Create she copies the signing secret, because Sellf shows it in full only once.',
      },
      async run(r, { m }) {
        await r.page.addStyleTag({ content: '[role=dialog] input[readonly]{filter:blur(9px)!important}' });
        await r.click(dialog(r).getByRole('button', { name: m('admin.webhooks.create'), exact: true }), { wide: true });
        await r.click(r.page.getByRole('button', { name: m('admin.webhooks.createdSecretDone') }), { wide: true });
      },
    },
    {
      say: {
        pl: 'Teraz klika Wyślij Test, wybiera Zakup zakończony i wysyła przykładowe dane.',
        en: 'Then she clicks Send Test, picks Purchase Completed and sends sample data.',
      },
      shot: {
        name: 'krok-2-test',
        alt: { pl: 'Okno testu webhooka ze zdarzeniem Zakup zakończony', en: 'Webhook test window with the Purchase Completed event' },
      },
      async run(r, { m }) {
        await r.click(r.page.getByRole('button', { name: label(m, 'admin.webhooks.testLabel') }), { wide: true });
        const event = dialog(r).locator('select');
        await r.select(event, 'purchase.completed');
        const send = dialog(r).getByRole('button', { name: m('admin.webhooks.testModal.sendTest') });
        await r.shot(this.shot.name, [dialog(r).getByText(m('admin.webhooks.testModal.selectInstruction')), event, send], 16, 440);
        const act = async () => {
          await send.click();
          await dialog(r).waitFor({ state: 'detached', timeout: 60_000 });
        };
        await r.click(send, { act, wide: true });
      },
    },
    {
      say: {
        pl: 'Dostawa jest udana. Po każdym zakupie n8n dostaje adres i dopisuje go do listy, a Ola niczego nie przepisuje.',
        en: 'The delivery succeeded. After every purchase n8n gets the address and adds it to the list, and Ola retypes nothing.',
      },
      shot: {
        name: 'krok-3-dostawa',
        alt: { pl: 'Logi webhooka z udaną dostawą zdarzenia Zakup zakończony', en: 'Webhook logs with a successful Purchase Completed delivery' },
      },
      async run(r, { m }) {
        await r.click(r.page.getByRole('button', { name: label(m, 'admin.webhooks.logsLabel') }), { wide: true });
        const row = dialog(r).getByText('200').first();
        await r.look(row);
        // The row goes first: the narrow table scrolls sideways to it.
        await r.shot(this.shot.name, [row, dialog(r).getByRole('heading').first()], 8, 440);
      },
    },
  ],
};
