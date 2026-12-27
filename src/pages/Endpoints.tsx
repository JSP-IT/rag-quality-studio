import { api } from '../api';
import { Badge, Empty, ErrorNotice, Loading, PageHeader, useCan, useLoad } from '../components/ui';
import { dateTime } from '../format';
import { useI18n } from '../i18n';
import { paths } from '../router';

export function Endpoints() {
  const { t, language } = useI18n();
  const manage = useCan()('admin');
  const list = useLoad(() => api.endpoints(), []);
  return (
    <>
      <PageHeader
        title={t('endpoints.title')}
        actions={
          manage ? (
            <a className="button" href={paths.endpoint(null)}>
              {t('endpoints.new')}
            </a>
          ) : null
        }
      >
        <p className="lead">{t('endpoints.intro')}</p>
      </PageHeader>
      <ErrorNotice error={list.error} />
      {list.data ? (
        list.data.length ? (
          <div className="table-wrap">
            <table>
              <caption className="visually-hidden">{t('endpoints.title')}</caption>
              <thead>
                <tr>
                  <th scope="col">{t('endpoints.name')}</th>
                  <th scope="col">{t('endpoints.adapter')}</th>
                  <th scope="col">{t('endpoints.target')}</th>
                  <th scope="col">{t('endpoints.credential')}</th>
                  <th scope="col">{t('common.updated')}</th>
                </tr>
              </thead>
              <tbody>
                {list.data.map((ep) => (
                  <tr key={ep.id}>
                    <td>
                      <a href={paths.endpoint(ep.id)}>{ep.name}</a> {ep.demo ? <Badge tone="info">{t('common.demo')}</Badge> : null}
                      {ep.description ? <div className="sub">{ep.description}</div> : null}
                    </td>
                    <td>{ep.adapter === 'rest' ? t('endpoints.adapterRest') : t('endpoints.adapterFixture')}</td>
                    <td>
                      {ep.settings.rest ? (
                        <code className="break">{ep.settings.rest.url}</code>
                      ) : (
                        t('endpoints.fixtureCount', { count: ep.settings.fixture?.responses.length ?? 0 })
                      )}
                    </td>
                    <td>{ep.adapter === 'rest' ? (ep.hasSecret ? t('endpoints.credentialStored') : t('endpoints.credentialNone')) : '–'}</td>
                    <td>{dateTime(ep.updatedAt, language)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty>{manage ? t('endpoints.none') : t('endpoints.noneYet')}</Empty>
        )
      ) : list.loading ? (
        <Loading />
      ) : null}
    </>
  );
}
