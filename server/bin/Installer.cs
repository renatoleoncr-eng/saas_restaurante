using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Text;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;

namespace MakalaInstaller
{
    public class InstallerForm : Form
    {
        private const string PAIR_ENDPOINT = "https://sistema.maksuites.com.pe/api/agent/pair";

        private Label lblTitle;
        private Label lblSubtitle;
        private Label lblCodePrompt;
        private TextBox txtCode;
        private Label lblStatus;
        private Button btnConnect;
        private ProgressBar progressBar;

        public InstallerForm()
        {
            ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12;

            this.Text = "Instalador de Impresion";
            this.Size = new Size(440, 320);
            this.StartPosition = FormStartPosition.CenterScreen;
            this.FormBorderStyle = FormBorderStyle.FixedDialog;
            this.MaximizeBox = false;
            this.MinimizeBox = false;
            this.BackColor = Color.White;

            lblTitle = new Label();
            lblTitle.Text = "Agente de Impresion";
            lblTitle.Font = new Font("Segoe UI", 15, FontStyle.Bold);
            lblTitle.ForeColor = Color.FromArgb(37, 99, 235);
            lblTitle.AutoSize = true;
            lblTitle.Location = new Point(30, 18);
            this.Controls.Add(lblTitle);

            lblSubtitle = new Label();
            lblSubtitle.Text = "Ingresa el codigo de 6 caracteres que aparece en tu panel web\n(Configuracion -> Impresoras -> Conectar nueva computadora).";
            lblSubtitle.Font = new Font("Segoe UI", 9, FontStyle.Regular);
            lblSubtitle.ForeColor = Color.FromArgb(75, 85, 99);
            lblSubtitle.AutoSize = true;
            lblSubtitle.Location = new Point(30, 52);
            this.Controls.Add(lblSubtitle);

            lblCodePrompt = new Label();
            lblCodePrompt.Text = "Codigo de conexion (ej. ABC-234):";
            lblCodePrompt.Font = new Font("Segoe UI", 9, FontStyle.Bold);
            lblCodePrompt.ForeColor = Color.FromArgb(31, 41, 55);
            lblCodePrompt.AutoSize = true;
            lblCodePrompt.Location = new Point(30, 98);
            this.Controls.Add(lblCodePrompt);

            txtCode = new TextBox();
            txtCode.Font = new Font("Consolas", 18, FontStyle.Bold);
            txtCode.TextAlign = HorizontalAlignment.Center;
            txtCode.CharacterCasing = CharacterCasing.Upper;
            txtCode.MaxLength = 7;
            txtCode.Size = new Size(360, 38);
            txtCode.Location = new Point(30, 120);
            txtCode.KeyDown += (s, e) =>
            {
                if (e.KeyCode == Keys.Enter)
                {
                    e.SuppressKeyPress = true;
                    BtnConnect_Click(s, EventArgs.Empty);
                }
            };
            this.Controls.Add(txtCode);

            progressBar = new ProgressBar();
            progressBar.Style = ProgressBarStyle.Marquee;
            progressBar.Size = new Size(360, 16);
            progressBar.Location = new Point(30, 170);
            progressBar.Visible = false;
            this.Controls.Add(progressBar);

            lblStatus = new Label();
            lblStatus.Text = "PC actual: " + Environment.MachineName;
            lblStatus.Font = new Font("Segoe UI", 8.5f, FontStyle.Regular);
            lblStatus.ForeColor = Color.FromArgb(107, 114, 128);
            lblStatus.Size = new Size(360, 38);
            lblStatus.Location = new Point(30, 192);
            this.Controls.Add(lblStatus);

            btnConnect = new Button();
            btnConnect.Text = "Conectar esta PC";
            btnConnect.Font = new Font("Segoe UI", 10, FontStyle.Bold);
            btnConnect.BackColor = Color.FromArgb(37, 99, 235);
            btnConnect.ForeColor = Color.White;
            btnConnect.FlatStyle = FlatStyle.Flat;
            btnConnect.FlatAppearance.BorderSize = 0;
            btnConnect.Size = new Size(180, 40);
            btnConnect.Location = new Point(120, 232);
            btnConnect.Click += BtnConnect_Click;
            this.Controls.Add(btnConnect);
        }

        private async void BtnConnect_Click(object sender, EventArgs e)
        {
            if (btnConnect.Text == "Cerrar")
            {
                this.Close();
                return;
            }

            string code = (txtCode.Text ?? "").Trim();
            if (code.Replace("-", "").Replace(" ", "").Length != 6)
            {
                lblStatus.Text = "Ingresa un codigo valido de 6 caracteres (ej. ABC-234).";
                lblStatus.ForeColor = Color.FromArgb(220, 38, 38);
                txtCode.Focus();
                return;
            }

            btnConnect.Enabled = false;
            txtCode.Enabled = false;
            progressBar.Visible = true;
            lblStatus.ForeColor = Color.FromArgb(37, 99, 235);
            lblStatus.Text = "Verificando codigo con el servidor...";

            try
            {
                string tenantName = await Task.Run(() => PairAndInstall(code));

                progressBar.Style = ProgressBarStyle.Blocks;
                progressBar.Value = 100;
                lblStatus.ForeColor = Color.FromArgb(22, 163, 74);
                lblStatus.Text = "Listo! Esta PC quedo conectada a " + tenantName + ".\nYa puedes cerrar esta ventana y volver a la web.";
                btnConnect.Text = "Cerrar";
                btnConnect.BackColor = Color.FromArgb(22, 163, 74);
                btnConnect.Enabled = true;
            }
            catch (Exception ex)
            {
                progressBar.Visible = false;
                lblStatus.ForeColor = Color.FromArgb(220, 38, 38);
                lblStatus.Text = ex.Message;
                btnConnect.Enabled = true;
                txtCode.Enabled = true;
                txtCode.Focus();
            }
        }

        private string PairAndInstall(string code)
        {
            var serializer = new JavaScriptSerializer();
            string payload = serializer.Serialize(new
            {
                code = code,
                agentId = Environment.MachineName
            });

            string serverUrl;
            string token;
            string tenantName;

            // 1. Exchange 6-char code for { serverUrl, token, tenantName }
            try
            {
                HttpWebRequest req = (HttpWebRequest)WebRequest.Create(PAIR_ENDPOINT);
                req.Method = "POST";
                req.ContentType = "application/json; charset=utf-8";
                req.Timeout = 15000;

                byte[] bodyBytes = Encoding.UTF8.GetBytes(payload);
                req.ContentLength = bodyBytes.Length;
                using (Stream reqStream = req.GetRequestStream())
                {
                    reqStream.Write(bodyBytes, 0, bodyBytes.Length);
                }

                using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse())
                using (StreamReader reader = new StreamReader(resp.GetResponseStream(), Encoding.UTF8))
                {
                    string json = reader.ReadToEnd();
                    var data = serializer.Deserialize<Dictionary<string, object>>(json);
                    serverUrl = data.ContainsKey("serverUrl") ? Convert.ToString(data["serverUrl"]) : "";
                    token = data.ContainsKey("token") ? Convert.ToString(data["token"]) : "";
                    tenantName = data.ContainsKey("tenantName") ? Convert.ToString(data["tenantName"]) : "tu restaurante";
                }
            }
            catch (WebException wex)
            {
                HttpWebResponse errResp = wex.Response as HttpWebResponse;
                if (errResp != null)
                {
                    int statusCode = (int)errResp.StatusCode;
                    if (statusCode == 401 || statusCode == 410)
                        throw new Exception("Codigo invalido o vencido. Genera uno nuevo en la web.");
                    if (statusCode == 429)
                        throw new Exception("Demasiados intentos fallidos. Espera 1 minuto e intenta de nuevo.");
                    if (statusCode == 409)
                        throw new Exception("Se alcanzo el limite maximo de computadoras activas.");
                }
                throw new Exception("No se pudo conectar con el servidor. Verifica tu internet.");
            }

            if (string.IsNullOrWhiteSpace(serverUrl) || string.IsNullOrWhiteSpace(token))
            {
                throw new Exception("Respuesta incompleta del servidor.");
            }

            this.Invoke((Action)(() =>
            {
                lblStatus.Text = "Instalando agente para " + tenantName + "... Por favor espera.";
            }));

            // 2. Download installer script using Bearer token (works in both warn & enforce modes)
            string tempPs1 = Path.Combine(Path.GetTempPath(), "install_agent_" + Guid.NewGuid().ToString("N") + ".ps1");
            try
            {
                HttpWebRequest dlReq = (HttpWebRequest)WebRequest.Create(serverUrl.TrimEnd('/') + "/api/agent/installer-ps1");
                dlReq.Method = "GET";
                dlReq.Headers["Authorization"] = "Bearer " + token;
                dlReq.Timeout = 20000;

                using (HttpWebResponse dlResp = (HttpWebResponse)dlReq.GetResponse())
                using (StreamReader reader = new StreamReader(dlResp.GetResponseStream(), Encoding.UTF8))
                {
                    string ps1Content = reader.ReadToEnd();
                    File.WriteAllText(tempPs1, ps1Content, new UTF8Encoding(false));
                }

                // 3. Execute PowerShell installer passing URL & token via EnvironmentVariables (never CLI args)
                ProcessStartInfo psi = new ProcessStartInfo();
                psi.FileName = "powershell.exe";
                psi.Arguments = string.Format("-WindowStyle Hidden -NoProfile -ExecutionPolicy Bypass -File \"{0}\"", tempPs1);
                psi.UseShellExecute = false;
                psi.CreateNoWindow = true;
                psi.EnvironmentVariables["PRINT_AGENT_INSTALL_URL"] = serverUrl;
                psi.EnvironmentVariables["PRINT_AGENT_INSTALL_TOKEN"] = token;

                using (Process process = Process.Start(psi))
                {
                    process.WaitForExit();
                    if (process.ExitCode != 0)
                    {
                        throw new Exception("Error al instalar el servicio (codigo " + process.ExitCode + ").");
                    }
                }
            }
            finally
            {
                try { if (File.Exists(tempPs1)) File.Delete(tempPs1); } catch { }
            }

            return tenantName;
        }

        [STAThread]
        static void Main()
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new InstallerForm());
        }
    }
}
